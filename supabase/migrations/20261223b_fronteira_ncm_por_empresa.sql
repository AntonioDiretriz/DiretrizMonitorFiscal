-- ═══════════════════════════════════════════════════════════════════
-- Fronteira ICMS → cálculo por NCM de cada empresa (como no sistema original)
--  1. ff_empresa_ncm_calculo: cada NCM da empresa com a sua lógica (ou "sem cobrança"),
--     os parâmetros (MVA por alíquota e por origem: montadora × demais) e vigência.
--  2. Funções para trocar a lógica de um NCM com nova vigência, corrigir datas e
--     registrar os NCMs novos das auditorias como "A classificar".
--  3. Marcação de uso e consumo nas notas e ajustes, e o resumo do extrato SEFAZ
--     guardado com a auditoria (para o resumo de contestação do PDF).
-- Pode rodar mais de uma vez. Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.ff_empresa_ncm_calculo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  ncm varchar(8) NOT NULL CHECK (ncm ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'),
  descricao_produto text,
  status text NOT NULL CHECK (status IN ('A_CLASSIFICAR','CLASSIFICADO','SEM_COBRANCA')),
  logica_calculo_id uuid REFERENCES public.ff_logicas_calculo(id),
  parametros jsonb NOT NULL DEFAULT '{}'::jsonb,
  fundamento text,
  vigencia_inicio date NOT NULL,
  vigencia_fim date,
  origem text NOT NULL DEFAULT 'MANUAL' CHECK (origem IN ('MANUAL','AUTOMATICO','COPIA')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid(),
  CONSTRAINT ff_empresa_ncm_calculo_logica_ck CHECK ((status = 'CLASSIFICADO') = (logica_calculo_id IS NOT NULL)),
  CONSTRAINT ff_empresa_ncm_calculo_fundamento_ck CHECK (status <> 'SEM_COBRANCA' OR length(btrim(coalesce(fundamento, ''))) > 0),
  CONSTRAINT ff_empresa_ncm_calculo_vigencia_ck CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio),
  CONSTRAINT ff_empresa_ncm_calculo_unq UNIQUE (empresa_id, ncm, vigencia_inicio),
  CONSTRAINT ff_empresa_ncm_calculo_sem_sobreposicao EXCLUDE USING gist (
    empresa_id WITH =, ncm WITH =, daterange(vigencia_inicio, vigencia_fim, '[]') WITH &&
  )
);
CREATE INDEX IF NOT EXISTS ff_empresa_ncm_calculo_empresa_ncm_idx ON public.ff_empresa_ncm_calculo (empresa_id, ncm);

DROP TRIGGER IF EXISTS ff_empresa_ncm_calculo_updated_at ON public.ff_empresa_ncm_calculo;
CREATE TRIGGER ff_empresa_ncm_calculo_updated_at BEFORE UPDATE ON public.ff_empresa_ncm_calculo
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Todos do escritório leem e registram NCMs "A classificar"; classificar, alterar e excluir
-- é de quem gere a Fronteira (mesma regra das fórmulas: ff_pode_gerir()).
ALTER TABLE public.ff_empresa_ncm_calculo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ff_empresa_ncm_calculo_ler ON public.ff_empresa_ncm_calculo;
CREATE POLICY ff_empresa_ncm_calculo_ler ON public.ff_empresa_ncm_calculo FOR SELECT TO authenticated
  USING (escritorio_id = public.dp_escritorio_id());
DROP POLICY IF EXISTS ff_empresa_ncm_calculo_incluir ON public.ff_empresa_ncm_calculo;
CREATE POLICY ff_empresa_ncm_calculo_incluir ON public.ff_empresa_ncm_calculo FOR INSERT TO authenticated
  WITH CHECK (escritorio_id = public.dp_escritorio_id() AND public.ff_empresa_do_escritorio(empresa_id)
    AND (status = 'A_CLASSIFICAR' OR public.ff_pode_gerir()));
DROP POLICY IF EXISTS ff_empresa_ncm_calculo_alterar ON public.ff_empresa_ncm_calculo;
CREATE POLICY ff_empresa_ncm_calculo_alterar ON public.ff_empresa_ncm_calculo FOR UPDATE TO authenticated
  USING (escritorio_id = public.dp_escritorio_id() AND public.ff_pode_gerir())
  WITH CHECK (escritorio_id = public.dp_escritorio_id() AND public.ff_pode_gerir());
DROP POLICY IF EXISTS ff_empresa_ncm_calculo_excluir ON public.ff_empresa_ncm_calculo;
CREATE POLICY ff_empresa_ncm_calculo_excluir ON public.ff_empresa_ncm_calculo FOR DELETE TO authenticated
  USING (escritorio_id = public.dp_escritorio_id() AND public.ff_pode_gerir());

-- Troca a lógica de um NCM já classificado: fecha a vigência atual na véspera e abre a nova.
-- Início igual ou anterior ao atual: corrige a própria linha (e fecha a anterior, se houver).
CREATE OR REPLACE FUNCTION public.ff_substituir_vinculo_ncm_calculo(
  p_vinculo_id uuid, p_inicio date, p_status text, p_logica_calculo_id uuid, p_parametros jsonb, p_fundamento text
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE atual public.ff_empresa_ncm_calculo; novo_id uuid; conflito date;
BEGIN
  SELECT * INTO atual FROM public.ff_empresa_ncm_calculo WHERE id = p_vinculo_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'vínculo não encontrado'; END IF;
  IF atual.vigencia_fim IS NOT NULL AND p_inicio > atual.vigencia_fim THEN RAISE EXCEPTION 'o vínculo atual já terminou em %', atual.vigencia_fim; END IF;
  IF p_inicio <= atual.vigencia_inicio THEN
    SELECT min(o.vigencia_inicio) INTO conflito FROM public.ff_empresa_ncm_calculo o
      WHERE o.empresa_id = atual.empresa_id AND o.ncm = atual.ncm AND o.id <> atual.id
        AND o.vigencia_inicio < atual.vigencia_inicio AND o.vigencia_inicio >= p_inicio;
    IF conflito IS NOT NULL THEN
      RAISE EXCEPTION 'já existe outra vigência deste NCM começando em %; corrija-a no histórico antes', to_char(conflito, 'DD/MM/YYYY');
    END IF;
    UPDATE public.ff_empresa_ncm_calculo o SET vigencia_fim = p_inicio - 1
      WHERE o.empresa_id = atual.empresa_id AND o.ncm = atual.ncm AND o.id <> atual.id
        AND o.vigencia_inicio < p_inicio AND coalesce(o.vigencia_fim, 'infinity'::date) >= p_inicio;
    UPDATE public.ff_empresa_ncm_calculo SET status = p_status, logica_calculo_id = p_logica_calculo_id,
      parametros = coalesce(p_parametros, '{}'::jsonb), fundamento = p_fundamento, vigencia_inicio = p_inicio,
      origem = 'MANUAL'
      WHERE id = atual.id;
    RETURN atual.id;
  END IF;
  UPDATE public.ff_empresa_ncm_calculo SET vigencia_fim = p_inicio - 1 WHERE id = atual.id;
  INSERT INTO public.ff_empresa_ncm_calculo (empresa_id, ncm, descricao_produto, status, logica_calculo_id, parametros, fundamento, vigencia_inicio, vigencia_fim, origem)
  VALUES (atual.empresa_id, atual.ncm, atual.descricao_produto, p_status, p_logica_calculo_id, coalesce(p_parametros, '{}'::jsonb), p_fundamento, p_inicio, atual.vigencia_fim, 'MANUAL')
  RETURNING id INTO novo_id;
  RETURN novo_id;
END $$;
REVOKE ALL ON FUNCTION public.ff_substituir_vinculo_ncm_calculo(uuid, date, text, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ff_substituir_vinculo_ncm_calculo(uuid, date, text, uuid, jsonb, text) TO authenticated;

-- Corrige as datas de uma vigência, sem sobrepor outra do mesmo NCM.
CREATE OR REPLACE FUNCTION public.ff_corrigir_vigencia_ncm_calculo(p_id uuid, p_inicio date, p_fim date)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v public.ff_empresa_ncm_calculo;
BEGIN
  IF NOT public.ff_pode_gerir() THEN RAISE EXCEPTION 'Sem permissão para corrigir vigências.'; END IF;
  IF p_inicio IS NULL THEN RAISE EXCEPTION 'Informe a data de início.'; END IF;
  IF p_fim IS NOT NULL AND p_fim < p_inicio THEN RAISE EXCEPTION 'A data de fim não pode ser anterior ao início.'; END IF;
  SELECT * INTO v FROM public.ff_empresa_ncm_calculo WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Vigência não encontrada.'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.ff_empresa_ncm_calculo o
    WHERE o.empresa_id = v.empresa_id AND o.ncm = v.ncm AND o.id <> p_id
      AND o.vigencia_inicio <= COALESCE(p_fim, 'infinity'::date)
      AND COALESCE(o.vigencia_fim, 'infinity'::date) >= p_inicio
  ) THEN
    RAISE EXCEPTION 'As datas se sobrepõem a outra vigência deste NCM. Corrija a outra vigência primeiro.';
  END IF;
  UPDATE public.ff_empresa_ncm_calculo SET vigencia_inicio = p_inicio, vigencia_fim = p_fim WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.ff_corrigir_vigencia_ncm_calculo(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ff_corrigir_vigencia_ncm_calculo(uuid, date, date) TO authenticated;

-- NCMs das notas sem vínculo vigente viram "A classificar" desde a data da primeira nota.
-- p_itens: [{"ncm": "87089990", "data": "2026-11-05", "descricao": "..."}]. Retorna quantos criou.
CREATE OR REPLACE FUNCTION public.ff_registrar_ncms_a_classificar(p_empresa_id uuid, p_itens jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE r record; v_fim date; v_total integer := 0;
BEGIN
  FOR r IN
    SELECT ncm, min(data) AS data, mode() WITHIN GROUP (ORDER BY descricao) AS descricao
    FROM (SELECT regexp_replace(coalesce(i->>'ncm', ''), '\D', '', 'g') AS ncm, (i->>'data')::date AS data, nullif(btrim(i->>'descricao'), '') AS descricao
          FROM jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) i) x
    WHERE length(ncm) = 8 AND data IS NOT NULL GROUP BY ncm
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.ff_empresa_ncm_calculo v WHERE v.empresa_id = p_empresa_id
        AND v.ncm IN (r.ncm, left(r.ncm, 6), left(r.ncm, 4))
        AND v.vigencia_inicio <= r.data AND (v.vigencia_fim IS NULL OR v.vigencia_fim >= r.data));
    SELECT min(v.vigencia_inicio) - 1 INTO v_fim FROM public.ff_empresa_ncm_calculo v
    WHERE v.empresa_id = p_empresa_id AND v.ncm = r.ncm AND v.vigencia_inicio > r.data;
    INSERT INTO public.ff_empresa_ncm_calculo (empresa_id, ncm, descricao_produto, status, vigencia_inicio, vigencia_fim, origem)
    VALUES (p_empresa_id, r.ncm, r.descricao, 'A_CLASSIFICAR', r.data, v_fim, 'AUTOMATICO') ON CONFLICT DO NOTHING;
    IF FOUND THEN v_total := v_total + 1; END IF;
  END LOOP;
  -- Completa o nome do produto de NCMs que estão sem descrição.
  UPDATE public.ff_empresa_ncm_calculo v SET descricao_produto = x.descricao
  FROM (SELECT regexp_replace(coalesce(i->>'ncm', ''), '\D', '', 'g') AS ncm,
               mode() WITHIN GROUP (ORDER BY nullif(btrim(i->>'descricao'), '')) AS descricao
        FROM jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) i GROUP BY 1) x
  WHERE v.empresa_id = p_empresa_id AND v.ncm = x.ncm AND x.descricao IS NOT NULL
    AND coalesce(btrim(v.descricao_produto), '') = '' AND public.ff_pode_gerir();
  RETURN v_total;
END $$;
REVOKE ALL ON FUNCTION public.ff_registrar_ncms_a_classificar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ff_registrar_ncms_a_classificar(uuid, jsonb) TO authenticated;

-- Uso e consumo marcado no ajuste manual da nota
ALTER TABLE public.ff_conferencia_notas ADD COLUMN IF NOT EXISTS uso_consumo boolean NOT NULL DEFAULT false;
ALTER TABLE public.ff_ajustes_conferencia ADD COLUMN IF NOT EXISTS uso_consumo boolean NOT NULL DEFAULT false;

-- Resumo do extrato SEFAZ da auditoria (total, vencimento e registro de cada nota):
--   {"numero": "10787517-9", "vencimento": "28/12/2026", "total": 219717.47,
--    "notas": [{"registro": "012.6...", "nNF": "220907", "cnpj": "...", "icms": 7135.57}]}
ALTER TABLE public.ff_sessoes_auditoria ADD COLUMN IF NOT EXISTS extrato jsonb;

NOTIFY pgrst, 'reload schema';

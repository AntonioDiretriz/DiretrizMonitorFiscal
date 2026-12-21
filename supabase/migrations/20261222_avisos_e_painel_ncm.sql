-- ═══════════════════════════════════════════════════════════════════
-- 1. Avisos de vencimento: cada escritório escolhe quantos dias antes avisar
-- 2. Painel Gerencial → NCMs: custo por origem, a partir dos itens dos XMLs
-- Pode rodar mais de uma vez. Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

-- 1. Sem linha gravada vale o padrão: 30, 15 e 7 dias
CREATE TABLE IF NOT EXISTS public.avisos_config (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,  -- dono do escritório
  tipo text NOT NULL CHECK (tipo IN ('certificado', 'certidao', 'caixa_postal')),
  dias int[] NOT NULL CHECK (cardinality(dias) BETWEEN 1 AND 8 AND 1 <= ALL (dias) AND 90 >= ALL (dias)),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tipo)
);
ALTER TABLE public.avisos_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS escritorio_le ON public.avisos_config;
DROP POLICY IF EXISTS escritorio_inclui ON public.avisos_config;
DROP POLICY IF EXISTS escritorio_edita ON public.avisos_config;
CREATE POLICY escritorio_le ON public.avisos_config FOR SELECT TO authenticated
  USING (user_id = (SELECT public.dp_escritorio_id()));
-- Grava o dono ou quem da equipe tem permissão de editar
CREATE POLICY escritorio_inclui ON public.avisos_config FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT public.dp_escritorio_id())
    AND (user_id = auth.uid() OR user_id = (SELECT public.equipe_dono(NULL, 'editar'))));
CREATE POLICY escritorio_edita ON public.avisos_config FOR UPDATE TO authenticated
  USING (user_id = (SELECT public.dp_escritorio_id())
    AND (user_id = auth.uid() OR user_id = (SELECT public.equipe_dono(NULL, 'editar'))))
  WITH CHECK (user_id = (SELECT public.dp_escritorio_id()));
GRANT SELECT, INSERT, UPDATE ON public.avisos_config TO authenticated;
GRANT SELECT ON public.avisos_config TO service_role;

-- 2. Resumo dos itens por NCM + unidade + origem. Respeita as regras de acesso
--    da tabela (SECURITY INVOKER) e devolve um único JSON, sem o limite de 1000 linhas.
CREATE INDEX IF NOT EXISTS idx_xmls_armazenados_dh_emi ON public.xmls_armazenados (dh_emi);

CREATE OR REPLACE FUNCTION public.painel_ncm(_de date, _ate date, _empresa uuid DEFAULT NULL, _sentido text DEFAULT 'compra')
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
WITH emp AS (
  SELECT e.id, left(regexp_replace(COALESCE(e.cnpj, ''), '\D', '', 'g'), 8) AS raiz FROM public.empresas e
), notas AS (
  -- A mesma nota pode estar na matriz e na filial: conta uma vez por grupo de CNPJ
  SELECT DISTINCT ON (x.ch_nfe, emp.raiz) x.ch_nfe, x.x_nome, x.cnpj_emitente, x.cnpj_dest, x.xml_data AS d,
         left(COALESCE(x.cnpj_emitente, ''), 8) = emp.raiz AS emitida,
         left(COALESCE(x.cnpj_dest, ''), 8) = emp.raiz AS recebida
    FROM public.xmls_armazenados x JOIN emp ON emp.id = x.empresa_id
   WHERE x.dh_emi >= (_de::timestamp AT TIME ZONE 'America/Recife')
     AND x.dh_emi < ((_ate + 1)::timestamp AT TIME ZONE 'America/Recife')
     AND NOT x.cancelada AND emp.raiz <> ''
     AND (_empresa IS NULL OR emp.raiz = (SELECT s.raiz FROM emp s WHERE s.id = _empresa))
   ORDER BY x.ch_nfe, emp.raiz, (x.xml_data ? 'itens') DESC
), lado AS (
  SELECT n.*, n.d->>'tpNF' = '0' AS importacao FROM notas n
   WHERE COALESCE(n.d->>'finNFe', '1') NOT IN ('3', '4')            -- ajuste e devolução
     AND CASE WHEN NOT (n.d ? 'itens') THEN
                CASE _sentido WHEN 'venda' THEN n.emitida AND NOT n.recebida ELSE n.recebida AND NOT n.emitida END
              WHEN _sentido = 'venda' THEN n.emitida AND NOT n.recebida AND n.d->>'tpNF' = '1'
              ELSE (n.recebida AND NOT n.emitida AND n.d->>'tpNF' = '1')
                OR (n.emitida AND n.d->>'tpNF' = '0' AND n.d->>'ufDest' = 'EX') END
), itens AS (
  SELECT l.ch_nfe, COALESCE(NULLIF(i->>'ncm', ''), 'sem NCM') AS ncm, upper(COALESCE(i->>'un', '')) AS un, i->>'desc' AS descricao,
         COALESCE(NULLIF(CASE WHEN _sentido = 'venda' OR l.importacao THEN l.d->>'ufDest' ELSE l.d->>'ufEmit' END, ''), '?') AS uf,
         CASE WHEN i->>'orig' IN ('1', '2', '6', '7') THEN 'Importado' WHEN i->>'orig' IN ('0', '3', '4', '5', '8') THEN 'Nacional' ELSE 'Não informado' END AS origem,
         CASE WHEN _sentido = 'venda' THEN '' WHEN l.importacao THEN COALESCE(l.d->>'xNomeDest', 'Exterior') ELSE COALESCE(l.x_nome, l.cnpj_emitente, '') END AS fornecedor,
         CASE WHEN _sentido = 'venda' OR l.importacao THEN '' ELSE COALESCE(l.cnpj_emitente, '') END AS cnpj,
         COALESCE((i->>'q')::numeric, 0) AS q, COALESCE((i->>'prod')::numeric, 0) AS prod,
         COALESCE((i->>'custo')::numeric, 0) AS custo, COALESCE((i->>'icms')::numeric, 0) AS icms
    FROM lado l CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.d->'itens') = 'array' THEN l.d->'itens' ELSE '[]'::jsonb END) i
   -- Fora: remessas e outras (x9xx), devoluções (x2xx, x41x, x553, x556) e transferências (x15x, x408/9, x552, x557)
   WHERE COALESCE(i->>'cfop', '') !~ '^[1-7](9|2|15|40[89]|41|55[2-7])'
), agrupado AS (
  SELECT ncm, un, uf, origem, cnpj, max(fornecedor) AS fornecedor, max(descricao) AS descricao, count(DISTINCT ch_nfe) AS notas,
         sum(q) AS qtd, sum(prod) AS produtos, sum(custo) AS custo, sum(icms) AS icms
    FROM itens GROUP BY ncm, un, uf, origem, cnpj, CASE WHEN cnpj = '' THEN fornecedor END
)
SELECT jsonb_build_object(
  'linhas', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM agrupado a), '[]'::jsonb),
  'notas', (SELECT count(*) FROM lado),
  'sem_itens', (SELECT count(*) FROM lado WHERE NOT (d ? 'itens')))
$$;
REVOKE EXECUTE ON FUNCTION public.painel_ncm(date, date, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.painel_ncm(date, date, uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

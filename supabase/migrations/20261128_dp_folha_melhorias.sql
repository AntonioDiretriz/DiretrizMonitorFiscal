-- ═══════════════════════════════════════════════════════════════════
-- Variáveis da Folha / VR — melhorias
--   1. Setor: várias competências do mesmo mês por empresa (uma por setor)
--   2. Responsável: cada colaboradora vê só as competências que criou
--      (dono do escritório e administradores veem todas)
--   3. Aviso por e-mail quando o cliente confirma o preenchimento
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

-- Dono do escritório ou administrador da equipe
CREATE OR REPLACE FUNCTION public.dp_eh_gestor()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    NOT EXISTS (SELECT 1 FROM public.usuarios_perfil WHERE user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.usuarios_perfil WHERE user_id = auth.uid() AND is_admin)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.dp_eh_gestor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dp_eh_gestor() TO authenticated;

-- ─────────────── Novas colunas ───────────────
ALTER TABLE public.dp_folha_competencias
  ADD COLUMN IF NOT EXISTS departamento text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS criado_por uuid,
  ADD COLUMN IF NOT EXISTS criado_por_email text,
  ADD COLUMN IF NOT EXISTS aviso_preenchido_em timestamptz;

-- Competências antigas: a responsável passa a ser quem enviou o link
UPDATE public.dp_folha_competencias
   SET criado_por = enviado_por, criado_por_email = enviado_por_email
 WHERE criado_por IS NULL AND enviado_por IS NOT NULL;

-- ─────────────── Uma competência por empresa + mês + setor ───────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT con.conname FROM pg_constraint con
     WHERE con.conrelid = 'public.dp_folha_competencias'::regclass AND con.contype = 'u'
       AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a
             WHERE a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)) = ARRAY['competencia','empresa_id','modulo']
  LOOP
    EXECUTE format('ALTER TABLE public.dp_folha_competencias DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS dp_folha_comp_unica_idx
  ON public.dp_folha_competencias (empresa_id, modulo, competencia, departamento);

-- ─────────────── Responsável: preenchida automaticamente ───────────────
CREATE OR REPLACE FUNCTION public.dp_folha_comp_responsavel()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.departamento := upper(btrim(coalesce(NEW.departamento, '')));
  IF TG_OP = 'INSERT' THEN
    NEW.criado_por := coalesce(NEW.criado_por, auth.uid());
  END IF;
  IF TG_OP = 'INSERT' OR NEW.criado_por IS DISTINCT FROM OLD.criado_por THEN
    NEW.criado_por_email := (SELECT email FROM auth.users WHERE id = NEW.criado_por);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dp_folha_comp_responsavel ON public.dp_folha_competencias;
CREATE TRIGGER dp_folha_comp_responsavel BEFORE INSERT OR UPDATE ON public.dp_folha_competencias
  FOR EACH ROW EXECUTE FUNCTION public.dp_folha_comp_responsavel();

-- ─────────────── Visibilidade ───────────────
-- Colaboradora: só as que criou (e as antigas sem responsável). Gestor: todas.
DROP POLICY IF EXISTS "dp_folha_comp_equipe" ON public.dp_folha_competencias;
CREATE POLICY "dp_folha_comp_equipe" ON public.dp_folha_competencias FOR ALL TO authenticated
  USING (escritorio_id = public.dp_escritorio_id()
         AND (public.dp_eh_gestor() OR criado_por IS NULL OR criado_por = auth.uid()))
  WITH CHECK (escritorio_id = public.dp_escritorio_id()
         AND (public.dp_eh_gestor() OR criado_por IS NULL OR criado_por = auth.uid()));

-- Rubricas, funcionários e valores seguem a mesma regra
CREATE OR REPLACE FUNCTION public.dp_competencia_do_escritorio(_competencia_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.dp_folha_competencias c
                  WHERE c.id = _competencia_id AND c.escritorio_id = public.dp_escritorio_id()
                    AND (public.dp_eh_gestor() OR c.criado_por IS NULL OR c.criado_por = auth.uid()))
$$;

-- ─────────────── Portal do cliente mostra o setor ───────────────
CREATE OR REPLACE FUNCTION public.dp_portal_obter(p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c record;
BEGIN
  SELECT fc.id, fc.competencia, fc.departamento, fc.status, fc.submitted_at, e.razao_social, e.cnpj, e.codigo_dominio
    INTO c
    FROM public.dp_folha_competencias fc JOIN public.empresas e ON e.id = fc.empresa_id
   WHERE fc.token = p_token AND fc.modulo = 'variaveis';
  IF NOT FOUND THEN RAISE EXCEPTION 'Link inválido'; END IF;
  RETURN jsonb_build_object(
    'competencia', c.competencia, 'departamento', c.departamento, 'status', c.status, 'submitted_at', c.submitted_at,
    'empresa', jsonb_build_object('nome', c.razao_social, 'cnpj', c.cnpj, 'codigo', c.codigo_dominio),
    'rubricas', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'nome', r.nome, 'codigo', r.codigo) ORDER BY r.posicao)
                            FROM public.dp_folha_rubricas r WHERE r.competencia_id = c.id), '[]'::jsonb),
    'funcionarios', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome, 'codigo', f.codigo) ORDER BY f.posicao)
                                FROM public.dp_folha_funcionarios f WHERE f.competencia_id = c.id), '[]'::jsonb),
    'lancamentos', coalesce((SELECT jsonb_agg(jsonb_build_object('funcionario_id', l.funcionario_id, 'rubrica_id', l.rubrica_id, 'valor', l.valor))
                               FROM public.dp_folha_lancamentos l JOIN public.dp_folha_funcionarios f ON f.id = l.funcionario_id
                              WHERE f.competencia_id = c.id), '[]'::jsonb)
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.dp_portal_obter(text) TO anon, authenticated;

-- ─────────────── E-mail quando o cliente confirma ───────────────
-- Só dispara na confirmação do cliente (submitted_at muda); "Travar" da equipe não avisa.
CREATE OR REPLACE FUNCTION public.dp_folha_avisar_preenchida()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.modulo = 'variaveis' AND NEW.submitted_at IS NOT NULL
     AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
    PERFORM net.http_post(
      url     := 'https://awdfeqxagqplpotjwant.supabase.co/functions/v1/avisar-folha-preenchida',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body    := jsonb_build_object('competencia_id', NEW.id)
    );
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dp_folha_avisar_preenchida ON public.dp_folha_competencias;
CREATE TRIGGER dp_folha_avisar_preenchida AFTER UPDATE OF submitted_at ON public.dp_folha_competencias
  FOR EACH ROW EXECUTE FUNCTION public.dp_folha_avisar_preenchida();

NOTIFY pgrst, 'reload schema';

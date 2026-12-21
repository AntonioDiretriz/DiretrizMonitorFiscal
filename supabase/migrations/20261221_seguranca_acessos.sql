-- ═══════════════════════════════════════════════════════════════════
-- Segurança: fecha acessos abertos demais
-- 1. Ninguém liga a própria equipe ao login de outra pessoa
-- 2. Confronto XML, histórico e aberturas de e-mail só do próprio escritório
-- 3. Registro de auditoria deixa de ser lido pela API
-- 4. Catálogo de rotinas deixa de ser acessível sem login
-- Execute no Supabase → SQL Editor (tudo ou nada)
-- ═══════════════════════════════════════════════════════════════════
BEGIN;

-- 1. O login do membro (user_id) só é gravado pela função manage-team-member,
--    que usa a chave de serviço (auth.uid() nulo).
CREATE OR REPLACE FUNCTION public.equipe_trava_login()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS NOT NULL THEN
      RAISE EXCEPTION 'O acesso do membro é criado pelo convite';
    END IF;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Não é permitido trocar o login do membro';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS equipe_trava_login ON public.usuarios_perfil;
CREATE TRIGGER equipe_trava_login BEFORE INSERT OR UPDATE ON public.usuarios_perfil
  FOR EACH ROW EXECUTE FUNCTION public.equipe_trava_login();

-- 2a. Confronto XML: remove todas as regras atuais (somam entre si) e cria uma por escritório
DO $$
DECLARE t text; p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['xmls_armazenados', 'fechamentos_mensais', 'excel_linhas_armazenadas'] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($f$CREATE POLICY escritorio_acessa ON public.%I FOR ALL TO authenticated
      USING (empresa_id IN (SELECT e.id FROM public.empresas e WHERE e.user_id = (SELECT public.dp_escritorio_id())))
      WITH CHECK (empresa_id IN (SELECT e.id FROM public.empresas e WHERE e.user_id = (SELECT public.dp_escritorio_id())))$f$, t);
  END LOOP;
END $$;

-- 2b. Histórico de obrigações (a tela grava com o id do dono do escritório)
DROP POLICY IF EXISTS "usuarios autenticados veem rotinas_historico" ON public.rotinas_historico;
DROP POLICY IF EXISTS "usuarios autenticados inserem rotinas_historico" ON public.rotinas_historico;
DROP POLICY IF EXISTS escritorio_le ON public.rotinas_historico;
DROP POLICY IF EXISTS escritorio_inclui ON public.rotinas_historico;
CREATE POLICY escritorio_le ON public.rotinas_historico FOR SELECT TO authenticated
  USING (user_id = (SELECT public.dp_escritorio_id()));
CREATE POLICY escritorio_inclui ON public.rotinas_historico FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT public.dp_escritorio_id()));

-- 2c. Aberturas de e-mail (IP e aparelho do cliente)
DROP POLICY IF EXISTS "Autenticados leem aberturas" ON public.email_aberturas;
DROP POLICY IF EXISTS escritorio_le ON public.email_aberturas;
CREATE POLICY escritorio_le ON public.email_aberturas FOR SELECT TO authenticated
  USING (notificacao_id IN (SELECT n.id FROM public.email_notificacoes n WHERE n.user_id = (SELECT public.dp_escritorio_id())));

-- 3. Nenhuma tela lê o audit_log; ele guarda CPF e dados completos. A gravação continua.
DROP POLICY IF EXISTS "audit_log_select" ON public.audit_log;

-- 4. Catálogo de rotinas: exige login; a gravação pelas telas continua como hoje
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rotina_modelo', 'perfil_modelo', 'perfil_rotina'] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    CONTINUE WHEN (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.' || t));
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY logado_le ON public.%I FOR SELECT TO authenticated USING (true)', t);
    IF t = 'rotina_modelo' THEN
      CREATE POLICY logado_inclui ON public.rotina_modelo FOR INSERT TO authenticated WITH CHECK (true);
      CREATE POLICY logado_edita ON public.rotina_modelo FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
    END IF;
  END LOOP;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- Conferência 1: logins ligados a mais de um escritório, ou donos cadastrados como membros.
-- O resultado esperado é vazio; se aparecer algo, investigar antes de seguir.
SELECT p.user_id, u.email, count(DISTINCT p.escritorio_owner_id) AS escritorios
  FROM public.usuarios_perfil p LEFT JOIN auth.users u ON u.id = p.user_id
 WHERE p.user_id IS NOT NULL
 GROUP BY p.user_id, u.email
HAVING count(DISTINCT p.escritorio_owner_id) > 1
    OR EXISTS (SELECT 1 FROM public.usuarios_perfil d WHERE d.escritorio_owner_id = p.user_id);

-- Conferência 2: regras que ainda liberam tudo a qualquer usuário
SELECT tablename, policyname, cmd, roles, qual, with_check FROM pg_policies
 WHERE schemaname = 'public'
   AND (qual IN ('true', '(auth.uid() IS NOT NULL)') OR with_check IN ('true', '(auth.uid() IS NOT NULL)'))
 ORDER BY tablename;

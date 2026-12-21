-- ═══════════════════════════════════════════════════════════════════
-- Segurança, parte 2: regras que existiam só no banco em uso
-- 1. Certificados: qualquer usuário logado lia, alterava e apagava todos
-- 2. Inclusões: qualquer usuário logado gravava em nome de outro escritório
-- 3. Catálogo de rotinas: ninguém apaga pela API (nenhuma tela apaga)
-- Execute no Supabase → SQL Editor (tudo ou nada)
-- ═══════════════════════════════════════════════════════════════════
BEGIN;

-- 1. Certificado gravado no nome de um membro passa para o dono do escritório
UPDATE public.certificados c
   SET user_id = m.escritorio_owner_id
  FROM public.usuarios_perfil m
 WHERE m.user_id = c.user_id AND m.escritorio_owner_id <> c.user_id;

DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'certificados' LOOP
    EXECUTE format('DROP POLICY %I ON public.certificados', p.policyname);
  END LOOP;
END $$;
ALTER TABLE public.certificados ENABLE ROW LEVEL SECURITY;
CREATE POLICY escritorio_acessa ON public.certificados FOR ALL TO authenticated
  USING (user_id = (SELECT public.dp_escritorio_id()))
  WITH CHECK (user_id = (SELECT public.dp_escritorio_id()));

-- 2. Só inclui no próprio escritório
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies
            WHERE schemaname = 'public' AND policyname = 'escritorio_insert' AND cmd = 'INSERT'
              AND tablename IN ('alertas', 'caixas_postais', 'certidoes', 'empresas', 'obrigacoes', 'plano_contas') LOOP
    EXECUTE format('ALTER POLICY escritorio_insert ON public.%I TO authenticated WITH CHECK (user_id = (SELECT public.dp_escritorio_id()))', t);
  END LOOP;
END $$;

-- 3.
DROP POLICY IF EXISTS auth_delete_rotina_modelo ON public.rotina_modelo;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- Conferência: regras atuais das tabelas principais e certificados que ficaram sem escritório
SELECT tablename, policyname, cmd, roles::text, qual, with_check FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename IN ('alertas', 'caixas_postais', 'certidoes', 'certificados', 'empresas', 'obrigacoes', 'plano_contas',
                     'socios', 'usuarios_perfil', 'email_notificacoes', 'documentos_financeiros', 'rotinas', 'contas_pagar')
UNION ALL
SELECT '>> certificados fora de um escritório com empresas', count(*)::text, NULL, NULL, NULL, NULL
  FROM public.certificados c WHERE NOT EXISTS (SELECT 1 FROM public.empresas e WHERE e.user_id = c.user_id)
 ORDER BY 1, 2;

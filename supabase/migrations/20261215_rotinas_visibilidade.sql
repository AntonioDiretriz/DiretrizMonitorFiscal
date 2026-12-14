-- ═══════════════════════════════════════════════════════════════════
-- Rotinas: quem vê o quê
-- Dono, administradores e gerentes (papel_rotinas = 'gerente') veem
-- todas as rotinas do escritório. Os demais membros veem só as rotinas
-- em que são responsáveis, revisores ou que eles mesmos criaram.
-- Checklist, comentários e evidências seguem a rotina.
--
-- 1. Coluna criado_por (quem criou a rotina)
-- 2. Rotinas criadas por membros passam para o escritório do dono
--    (antes ficavam no login do membro e sumiam para o resto da equipe)
-- 3. Funções de apoio
-- 4. Novas regras de acesso (RLS)
-- Execute no Supabase → SQL Editor. Rode ANTES de publicar o front.
-- ═══════════════════════════════════════════════════════════════════

-- Antes: regras atuais
SELECT tablename, policyname, cmd FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename IN ('rotinas','rotinas_tarefas','rotinas_comentarios','rotinas_evidencias')
 ORDER BY tablename, policyname;

-- Antes: rotinas gravadas no login de um membro (deveriam estar no dono)
SELECT p.nome AS membro, count(*) AS rotinas
  FROM public.rotinas r JOIN public.usuarios_perfil p ON p.user_id = r.user_id
 GROUP BY p.nome ORDER BY p.nome;

-- 1. Quem criou
ALTER TABLE public.rotinas
  ADD COLUMN IF NOT EXISTS criado_por uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL;

-- 2. Rotina gravada no login de um membro → escritório do dono (o membro vira criado_por)
UPDATE public.rotinas r
   SET criado_por = COALESCE(r.criado_por, r.user_id),
       user_id    = (SELECT p.escritorio_owner_id FROM public.usuarios_perfil p
                      WHERE p.user_id = r.user_id ORDER BY p.created_at LIMIT 1)
 WHERE EXISTS (SELECT 1 FROM public.usuarios_perfil p
                WHERE p.user_id = r.user_id
                  AND p.escritorio_owner_id IS NOT NULL
                  AND p.escritorio_owner_id <> r.user_id);

CREATE INDEX IF NOT EXISTS idx_rotinas_criado_por ON public.rotinas(criado_por);
CREATE INDEX IF NOT EXISTS idx_rotinas_revisor_id ON public.rotinas(revisor_id);

-- 3. Funções de apoio (mesma regra do front: o perfil mais antigo do login vale)
CREATE OR REPLACE FUNCTION public.rotinas_escritorio()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT p.escritorio_owner_id FROM public.usuarios_perfil p
      WHERE p.user_id = auth.uid() ORDER BY p.created_at LIMIT 1),
    auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.rotinas_meu_perfil()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM public.usuarios_perfil p
   WHERE p.user_id = auth.uid() ORDER BY p.created_at LIMIT 1
$$;

-- Dono (sem perfil), administrador ou gerente de rotinas
CREATE OR REPLACE FUNCTION public.rotinas_ve_todas()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT p.is_admin OR COALESCE(p.papel_rotinas, '') = 'gerente'
       FROM public.usuarios_perfil p
      WHERE p.user_id = auth.uid() ORDER BY p.created_at LIMIT 1),
    true)
$$;

REVOKE EXECUTE ON FUNCTION public.rotinas_escritorio(), public.rotinas_meu_perfil(), public.rotinas_ve_todas() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.rotinas_escritorio(), public.rotinas_meu_perfil(), public.rotinas_ve_todas() TO authenticated;

-- 4. Remove as regras antigas destas tabelas (qualquer nome) e cria as novas
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename, policyname FROM pg_policies
            WHERE schemaname = 'public'
              AND tablename IN ('rotinas','rotinas_tarefas','rotinas_comentarios','rotinas_evidencias')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $$;

ALTER TABLE public.rotinas             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rotinas_tarefas     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rotinas_comentarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rotinas_evidencias  ENABLE ROW LEVEL SECURITY;

-- Rotinas
CREATE POLICY rotinas_ler ON public.rotinas FOR SELECT TO authenticated USING (
  user_id = (SELECT public.rotinas_escritorio())
  AND ( (SELECT public.rotinas_ve_todas())
        OR criado_por     = auth.uid()
        OR responsavel_id = (SELECT public.rotinas_meu_perfil())
        OR revisor_id     = (SELECT public.rotinas_meu_perfil()) )
);
CREATE POLICY rotinas_incluir ON public.rotinas FOR INSERT TO authenticated WITH CHECK (
  user_id = (SELECT public.rotinas_escritorio())
);
CREATE POLICY rotinas_editar ON public.rotinas FOR UPDATE TO authenticated USING (
  user_id = (SELECT public.rotinas_escritorio())
  AND ( (SELECT public.rotinas_ve_todas())
        OR criado_por     = auth.uid()
        OR responsavel_id = (SELECT public.rotinas_meu_perfil())
        OR revisor_id     = (SELECT public.rotinas_meu_perfil()) )
) WITH CHECK (
  user_id = (SELECT public.rotinas_escritorio())
);
CREATE POLICY rotinas_excluir ON public.rotinas FOR DELETE TO authenticated USING (
  user_id = (SELECT public.rotinas_escritorio())
  AND ( (SELECT public.rotinas_ve_todas()) OR criado_por = auth.uid() )
);

-- Checklist (as regras de "rotinas" valem dentro do EXISTS)
CREATE POLICY tarefas_ler ON public.rotinas_tarefas FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));
CREATE POLICY tarefas_incluir ON public.rotinas_tarefas FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));
CREATE POLICY tarefas_editar ON public.rotinas_tarefas FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));
CREATE POLICY tarefas_excluir ON public.rotinas_tarefas FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));

-- Comentários / histórico da rotina
CREATE POLICY comentarios_ler ON public.rotinas_comentarios FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));
CREATE POLICY comentarios_incluir ON public.rotinas_comentarios FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));

-- Evidências
CREATE POLICY evidencias_ler ON public.rotinas_evidencias FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));
CREATE POLICY evidencias_incluir ON public.rotinas_evidencias FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));
CREATE POLICY evidencias_excluir ON public.rotinas_evidencias FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.rotinas r WHERE r.id = rotina_id));

NOTIFY pgrst, 'reload schema';

-- Depois: nenhuma linha (nenhuma rotina no login de membro)
SELECT p.nome AS membro, count(*) AS rotinas
  FROM public.rotinas r JOIN public.usuarios_perfil p ON p.user_id = r.user_id
 GROUP BY p.nome ORDER BY p.nome;

-- Depois: o que cada membro passa a ver
SELECT p.nome,
       CASE WHEN p.is_admin THEN 'administrador: todas'
            WHEN COALESCE(p.papel_rotinas,'') = 'gerente' THEN 'gerente: todas'
            ELSE 'só as suas' END AS acesso,
       (SELECT count(*) FROM public.rotinas r
         WHERE r.user_id = p.escritorio_owner_id
           AND (r.responsavel_id = p.id OR r.revisor_id = p.id)) AS rotinas_como_responsavel_ou_revisor
  FROM public.usuarios_perfil p
 ORDER BY acesso, p.nome;

-- ═══════════════════════════════════════════════════════════════════
-- Equipe ligada ao escritório certo
-- 1. Membros cadastrados por um administrador (e não pelo dono) ficavam
--    num "escritório" do administrador, sem as empresas: passa para o dono
-- 2. Administradores podem ver e cadastrar a equipe do escritório
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

-- 1. Antes
SELECT p.nome, p.email, o.email AS ligado_a,
       CASE WHEN EXISTS (SELECT 1 FROM public.usuarios_perfil m WHERE m.user_id = p.escritorio_owner_id) THEN 'ERRADO: é um membro' ELSE 'ok: dono' END AS situacao
  FROM public.usuarios_perfil p LEFT JOIN auth.users o ON o.id = p.escritorio_owner_id
 ORDER BY situacao, p.nome;

UPDATE public.usuarios_perfil p
   SET escritorio_owner_id = m.escritorio_owner_id
  FROM public.usuarios_perfil m
 WHERE m.user_id = p.escritorio_owner_id
   AND m.escritorio_owner_id <> p.escritorio_owner_id
   AND p.id <> m.id;

-- O mesmo para departamentos criados por administradores
UPDATE public.departamentos d
   SET user_id = m.escritorio_owner_id
  FROM public.usuarios_perfil m
 WHERE m.user_id = d.user_id
   AND NOT EXISTS (SELECT 1 FROM public.departamentos x WHERE x.user_id = m.escritorio_owner_id AND x.nome = d.nome);

-- 2. Administrador da equipe gerencia a equipe do escritório
DROP POLICY IF EXISTS "Admin manages team" ON public.usuarios_perfil;
CREATE POLICY "Admin manages team" ON public.usuarios_perfil FOR ALL TO authenticated
  USING (escritorio_owner_id = (SELECT public.equipe_dono(NULL, 'admin')))
  WITH CHECK (escritorio_owner_id = (SELECT public.equipe_dono(NULL, 'admin')));

NOTIFY pgrst, 'reload schema';

-- Depois: todos devem estar "ok: dono"
SELECT p.nome, p.email, o.email AS ligado_a,
       CASE WHEN EXISTS (SELECT 1 FROM public.usuarios_perfil m WHERE m.user_id = p.escritorio_owner_id) THEN 'ERRADO: é um membro' ELSE 'ok: dono' END AS situacao
  FROM public.usuarios_perfil p LEFT JOIN auth.users o ON o.id = p.escritorio_owner_id
 ORDER BY situacao, p.nome;

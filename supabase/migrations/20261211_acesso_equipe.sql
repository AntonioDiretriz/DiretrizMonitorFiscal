-- ═══════════════════════════════════════════════════════════════════
-- Acesso da equipe
-- 1. Libera as telas de cada módulo já marcado para o membro
-- 2. Liga ao perfil o login que já existe com o mesmo e-mail
-- 3. Mostra a situação de cada membro
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

-- 1. O cadastro gravava só o módulo ("fiscal"), sem as telas dele
WITH telas(modulo, itens) AS (VALUES
  ('certidoes',    ARRAY['certidoes:dashboard','certidoes:empresas','certidoes:logs']),
  ('certificados', ARRAY['certificados:ativos','certificados:vencidos','certificados:arquivados']),
  ('caixas',       ARRAY['caixas:dashboard','caixas:mensagens']),
  ('prazos',       ARRAY['prazos:controle']),
  ('financeiro',   ARRAY['financeiro:visao','financeiro:insight','financeiro:contas-pagar','financeiro:obrigacoes']),
  ('rotinas',      ARRAY['rotinas:tarefas','rotinas:calendario','rotinas:dashboard','rotinas:automacao']),
  ('dp',           ARRAY['dp:admissoes','dp:variaveis','dp:vr','dp:analise-folha']),
  ('fiscal',       ARRAY['fiscal:apuracao-lp','fiscal:apuracao-lr','fiscal:confronto-xml','fiscal:conciliacao-iss','fiscal:fronteira']),
  ('relatorios',   ARRAY['relatorios:analise'])
), novos AS (
  SELECT p.id, array_agg(DISTINCT x.item) AS modulos
    FROM public.usuarios_perfil p
    CROSS JOIN LATERAL (
      SELECT unnest(p.modulos) AS item
      UNION
      SELECT unnest(t.itens) FROM telas t WHERE t.modulo = ANY(p.modulos)
    ) x
   WHERE NOT p.is_admin AND x.item IS NOT NULL
   GROUP BY p.id
)
UPDATE public.usuarios_perfil p SET modulos = n.modulos FROM novos n WHERE n.id = p.id;

-- 2. Só contas com e-mail confirmado e que não pertencem a outro perfil nem ao dono
UPDATE public.usuarios_perfil p
   SET user_id = u.id
  FROM auth.users u
 WHERE p.user_id IS NULL
   AND lower(u.email) = lower(p.email)
   AND u.email_confirmed_at IS NOT NULL
   AND u.id <> p.escritorio_owner_id
   AND NOT EXISTS (SELECT 1 FROM public.usuarios_perfil o WHERE o.user_id = u.id OR o.escritorio_owner_id = u.id)
   AND p.id = (SELECT x.id FROM public.usuarios_perfil x
                WHERE x.user_id IS NULL AND lower(x.email) = lower(p.email)
                ORDER BY x.created_at DESC LIMIT 1);

-- 3. Situação de cada membro
SELECT p.nome, p.email,
       CASE
         WHEN p.user_id IS NOT NULL AND u.email_confirmed_at IS NULL THEN 'Login sem e-mail confirmado'
         WHEN p.user_id IS NOT NULL AND lower(u.email) <> lower(p.email) THEN 'Login com outro e-mail: ' || u.email
         WHEN p.user_id IS NOT NULL THEN 'OK'
         WHEN EXISTS (SELECT 1 FROM auth.users a WHERE lower(a.email) = lower(p.email)) THEN 'Conta existe, mas não ligada'
         ELSE 'SEM LOGIN: edite em Equipe e defina uma senha'
       END AS situacao,
       (SELECT count(*) FROM public.usuarios_perfil d WHERE lower(d.email) = lower(p.email)) AS perfis_com_este_email,
       u.last_sign_in_at AT TIME ZONE 'America/Sao_Paulo' AS ultimo_acesso
  FROM public.usuarios_perfil p
  LEFT JOIN auth.users u ON u.id = p.user_id
 ORDER BY situacao DESC, p.nome;

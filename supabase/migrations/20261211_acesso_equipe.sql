-- ═══════════════════════════════════════════════════════════════════
-- Acesso da equipe
-- 1. Libera as telas de cada módulo já marcado para o membro
-- 2. Liga ao perfil o login que já existe com o mesmo e-mail
-- 3. Deixa a equipe ler os dados do escritório, conforme módulo e permissões
-- 4. Mostra a situação de cada membro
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

-- 3. Escritório do membro logado, se ele tiver o módulo e a permissão pedida
CREATE OR REPLACE FUNCTION public.equipe_dono(p_modulo text, p_acao text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.escritorio_owner_id
    FROM public.usuarios_perfil p
   WHERE p.user_id = auth.uid()
     AND (p.is_admin OR (
           (p_modulo IS NULL OR p_modulo = ANY(COALESCE(p.modulos, '{}')))
           AND CASE p_acao
                 WHEN 'ler'     THEN true
                 WHEN 'incluir' THEN p.pode_incluir
                 WHEN 'editar'  THEN p.pode_editar
                 WHEN 'excluir' THEN p.pode_excluir
                 ELSE false
               END))
   ORDER BY p.created_at
   LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION public.equipe_dono(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipe_dono(text, text) TO authenticated;

-- Membro não pode passar um registro do escritório para o próprio nome
CREATE OR REPLACE FUNCTION public.equipe_trava_dono()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id AND auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Não é permitido trocar o dono do registro';
  END IF;
  RETURN NEW;
END $$;

-- As regras do dono continuam iguais; estas somam o acesso da equipe.
-- Módulo vazio = qualquer membro. Senhas e chaves de banco ficam só com o dono.
DO $$
DECLARE r record; m text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('empresas', NULL),
    ('caixas_postais', 'caixas'), ('caixas_postais_historico', 'caixas'),
    ('documentos_financeiros', 'relatorios'),
    ('catalogo_obrigacoes', 'rotinas'), ('documentos_pendentes', 'rotinas'),
    ('rotina_automacao_config', 'rotinas'), ('rotina_automacao_log', 'rotinas'),
    ('contas_pagar', 'financeiro'), ('contas_bancarias', 'financeiro'), ('plano_contas', 'financeiro'),
    ('transacoes_bancarias', 'financeiro'), ('fornecedores', 'financeiro'), ('obrigacoes', 'financeiro'),
    ('conciliacoes', 'financeiro'), ('importacoes_bancarias', 'financeiro')
  ) AS v(tabela, modulo)
  LOOP
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
       WHERE c.table_schema = 'public' AND c.table_name = r.tabela AND c.column_name = 'user_id' AND c.data_type = 'uuid');
    m := quote_nullable(r.modulo) || '::text';
    EXECUTE format('DROP POLICY IF EXISTS equipe_ler ON public.%I', r.tabela);
    EXECUTE format('DROP POLICY IF EXISTS equipe_incluir ON public.%I', r.tabela);
    EXECUTE format('DROP POLICY IF EXISTS equipe_editar ON public.%I', r.tabela);
    EXECUTE format('DROP POLICY IF EXISTS equipe_excluir ON public.%I', r.tabela);
    EXECUTE format('CREATE POLICY equipe_ler ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT public.equipe_dono(%s, ''ler'')))', r.tabela, m);
    EXECUTE format('CREATE POLICY equipe_incluir ON public.%I FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT public.equipe_dono(%s, ''incluir'')))', r.tabela, m);
    EXECUTE format('CREATE POLICY equipe_editar ON public.%I FOR UPDATE TO authenticated USING (user_id = (SELECT public.equipe_dono(%s, ''editar''))) WITH CHECK (user_id = (SELECT public.equipe_dono(%s, ''editar'')))', r.tabela, m, m);
    EXECUTE format('CREATE POLICY equipe_excluir ON public.%I FOR DELETE TO authenticated USING (user_id = (SELECT public.equipe_dono(%s, ''excluir'')))', r.tabela, m);
    EXECUTE format('DROP TRIGGER IF EXISTS equipe_trava_dono ON public.%I', r.tabela);
    EXECUTE format('CREATE TRIGGER equipe_trava_dono BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.equipe_trava_dono()', r.tabela);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- 4. Situação de cada membro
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

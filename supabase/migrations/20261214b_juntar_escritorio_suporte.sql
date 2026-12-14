-- ═══════════════════════════════════════════════════════════════════
-- Junta o escritório da conta suporte no escritório da contato
-- • Empresa repetida (mesmo CNPJ): completa os campos vazios da empresa
--   da contato com os da cópia e apaga a cópia
-- • Empresa que só existe na suporte: passa para a contato
-- • Departamentos e sócios vão junto; a suporte vira administradora da equipe
-- Tudo roda junto: se algo falhar, nada muda.
-- ═══════════════════════════════════════════════════════════════════
DO $$
DECLARE
  dono uuid := (SELECT id FROM auth.users WHERE email = 'contato@diretriz.cnt.br');
  sup  uuid := (SELECT id FROM auth.users WHERE email = 'suportehefsys@gmail.com');
  col text;
  n_completadas int; n_movidas int; n_apagadas int;
BEGIN
  IF dono IS NULL OR sup IS NULL THEN RAISE EXCEPTION 'Conta contato ou suporte não encontrada'; END IF;

  CREATE TEMP TABLE par ON COMMIT DROP AS
  SELECT s.id AS copia, c.id AS original
    FROM public.empresas s
    JOIN LATERAL (
      SELECT c.id FROM public.empresas c
       WHERE c.user_id = dono AND regexp_replace(c.cnpj, '\D', '', 'g') = regexp_replace(s.cnpj, '\D', '', 'g')
       ORDER BY c.created_at LIMIT 1) c ON true
   WHERE s.user_id = sup;

  -- 1. Completa só os campos vazios da empresa da contato (os que existirem na tabela)
  FOR col IN
    SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'empresas'
       AND column_name IN ('codigo_dominio','grupo_economico','regime_tributario','municipio','uf','cep','logradouro','numero',
                           'complemento','bairro','inscricao_estadual','inscricao_municipal','email_responsavel','telefone','responsavel')
  LOOP
    EXECUTE format(
      'UPDATE public.empresas c SET %1$I = s.%1$I FROM par, public.empresas s
        WHERE c.id = par.original AND s.id = par.copia
          AND (c.%1$I IS NULL OR btrim(c.%1$I::text) = '''') AND s.%1$I IS NOT NULL AND btrim(s.%1$I::text) <> ''''', col);
  END LOOP;
  GET DIAGNOSTICS n_completadas = ROW_COUNT;

  -- Sócios da cópia vão para a original, se ela ainda não tiver sócios
  UPDATE public.socios so SET empresa_id = par.original, user_id = dono
    FROM par
   WHERE so.empresa_id = par.copia
     AND NOT EXISTS (SELECT 1 FROM public.socios x WHERE x.empresa_id = par.original);

  -- 2. Empresas que só existem na suporte passam para a contato, com os sócios
  UPDATE public.socios so SET user_id = dono
    FROM public.empresas s
   WHERE so.empresa_id = s.id AND s.user_id = sup AND s.id NOT IN (SELECT copia FROM par);
  UPDATE public.empresas SET user_id = dono WHERE user_id = sup AND id NOT IN (SELECT copia FROM par);
  GET DIAGNOSTICS n_movidas = ROW_COUNT;

  -- 3. Apaga as cópias repetidas
  DELETE FROM public.empresas WHERE id IN (SELECT copia FROM par);
  GET DIAGNOSTICS n_apagadas = ROW_COUNT;

  -- 4. Departamentos que a contato não tem; regras repetidas da suporte saem
  UPDATE public.departamentos d SET user_id = dono
   WHERE d.user_id = sup AND NOT EXISTS (SELECT 1 FROM public.departamentos x WHERE x.user_id = dono AND lower(x.nome) = lower(d.nome));
  DELETE FROM public.departamentos WHERE user_id = sup;
  DELETE FROM public.fiscal_regras_receita WHERE escritorio_id = sup;

  -- 5. Suporte entra na equipe da contato como administradora
  INSERT INTO public.usuarios_perfil (user_id, escritorio_owner_id, nome, email, is_admin, pode_incluir, pode_editar, pode_excluir)
  SELECT sup, dono, 'Suporte Hefsys', 'suportehefsys@gmail.com', true, true, true, true
   WHERE NOT EXISTS (SELECT 1 FROM public.usuarios_perfil WHERE user_id = sup);

  RAISE NOTICE 'Campos completados: %, empresas passadas para a contato: %, cópias apagadas: %', n_completadas, n_movidas, n_apagadas;
END $$;

-- Confere: a suporte não deve ter mais nada próprio, e a contato fica com todas as empresas
SELECT u.email,
       (SELECT count(*) FROM public.empresas e WHERE e.user_id = u.id) AS empresas,
       (SELECT count(*) FROM public.departamentos d WHERE d.user_id = u.id) AS departamentos,
       (SELECT o.email FROM public.usuarios_perfil p JOIN auth.users o ON o.id = p.escritorio_owner_id WHERE p.user_id = u.id) AS equipe_de
  FROM auth.users u WHERE u.email IN ('contato@diretriz.cnt.br', 'suportehefsys@gmail.com');

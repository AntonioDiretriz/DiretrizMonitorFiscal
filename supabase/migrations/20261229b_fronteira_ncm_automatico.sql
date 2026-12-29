-- ═══════════════════════════════════════════════════════════════════
-- Fronteira ICMS → classificação automática dos NCMs da empresa
-- Cada NCM "A classificar" da empresa recebe o cálculo que as outras empresas do escritório
-- com o MESMO REGIME (perfil fiscal vigente) usam para ele, com os parâmetros (MVAs 4/7/12,
-- montadora × demais, alíquota interna). Vale o vínculo mais específico (8 > 6 > 4 dígitos)
-- e, entre iguais, o usado por mais empresas. Fica com origem AUTOMATICO para revisão;
-- o que nenhuma empresa tem continua "A classificar".
-- Roda ao salvar o perfil fiscal, ao processar uma auditoria e pelo botão da aba NCMs.
-- Pode rodar mais de uma vez. Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.ff_classificar_ncms_automatico(p_empresa_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_esc uuid := public.dp_escritorio_id();
  v_regime text;
  r record;
  c record;
  v_total integer := 0;
BEGIN
  IF v_esc IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.ff_empresa_ncm_calculo WHERE empresa_id = p_empresa_id AND escritorio_id = v_esc
  ) THEN
    RETURN 0;
  END IF;

  SELECT upper(btrim(regime)) INTO v_regime
  FROM public.ff_perfis_fiscais
  WHERE empresa_id = p_empresa_id AND escritorio_id = v_esc AND vigencia_fim IS NULL
  ORDER BY vigencia_inicio DESC
  LIMIT 1;
  IF coalesce(v_regime, '') = '' THEN RETURN 0; END IF;

  FOR r IN
    SELECT id, ncm FROM public.ff_empresa_ncm_calculo
    WHERE empresa_id = p_empresa_id AND escritorio_id = v_esc AND status = 'A_CLASSIFICAR'
  LOOP
    SELECT o.status, o.logica_calculo_id, o.parametros, o.fundamento INTO c
    FROM public.ff_empresa_ncm_calculo o
    JOIN public.ff_perfis_fiscais p
      ON p.empresa_id = o.empresa_id AND p.escritorio_id = v_esc
     AND p.vigencia_fim IS NULL AND upper(btrim(p.regime)) = v_regime
    WHERE o.escritorio_id = v_esc
      AND o.empresa_id <> p_empresa_id
      AND o.status IN ('CLASSIFICADO', 'SEM_COBRANCA')
      AND o.vigencia_fim IS NULL
      AND o.ncm IN (r.ncm, left(r.ncm, 6), left(r.ncm, 4))
      AND (o.logica_calculo_id IS NULL OR EXISTS (
        SELECT 1 FROM public.ff_logicas_calculo l WHERE l.id = o.logica_calculo_id AND l.ativa))
    GROUP BY o.status, o.logica_calculo_id, o.parametros, o.fundamento, length(o.ncm)
    ORDER BY length(o.ncm) DESC, count(DISTINCT o.empresa_id) DESC, max(o.updated_at) DESC
    LIMIT 1;
    CONTINUE WHEN NOT FOUND;

    UPDATE public.ff_empresa_ncm_calculo
    SET status = c.status,
        logica_calculo_id = CASE WHEN c.status = 'CLASSIFICADO' THEN c.logica_calculo_id END,
        parametros = CASE WHEN c.status = 'CLASSIFICADO' THEN coalesce(c.parametros, '{}'::jsonb) - 'sugestao_logica_id' ELSE '{}'::jsonb END,
        fundamento = CASE WHEN c.status = 'SEM_COBRANCA' THEN c.fundamento END,
        origem = 'AUTOMATICO'
    WHERE id = r.id;
    v_total := v_total + 1;
  END LOOP;
  RETURN v_total;
END $$;
REVOKE ALL ON FUNCTION public.ff_classificar_ncms_automatico(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ff_classificar_ncms_automatico(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- 1. Grupo econômico nas empresas (pastas em VR / Variáveis da Folha)
-- 2. Avisos de confirmação das variáveis: equipe + comprovante ao cliente,
--    com registro de erro e reenvio
-- 3. Rotinas: alerta diário por e-mail de atividades atrasadas
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS pg_net;

-- ─────────────── 1. Grupo econômico ───────────────
ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS grupo_economico text;
CREATE INDEX IF NOT EXISTS empresas_grupo_economico_idx ON public.empresas (user_id, grupo_economico);

-- ─────────────── 2. Avisos das variáveis da folha ───────────────
ALTER TABLE public.dp_folha_competencias
  ADD COLUMN IF NOT EXISTS cliente_email text,
  ADD COLUMN IF NOT EXISTS aviso_erro text,
  ADD COLUMN IF NOT EXISTS cliente_aviso_em timestamptz;

-- Portal: devolve o setor e o e-mail sugerido para o comprovante
CREATE OR REPLACE FUNCTION public.dp_portal_obter(p_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c record;
BEGIN
  SELECT fc.id, fc.competencia, fc.departamento, fc.status, fc.submitted_at,
         coalesce(fc.cliente_email, e.email_responsavel) AS email_sugerido,
         e.razao_social, e.cnpj, e.codigo_dominio
    INTO c
    FROM public.dp_folha_competencias fc JOIN public.empresas e ON e.id = fc.empresa_id
   WHERE fc.token = p_token AND fc.modulo = 'variaveis';
  IF NOT FOUND THEN RAISE EXCEPTION 'Link inválido'; END IF;
  RETURN jsonb_build_object(
    'competencia', c.competencia, 'departamento', c.departamento, 'status', c.status, 'submitted_at', c.submitted_at,
    'email_sugerido', c.email_sugerido,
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

-- Confirmação do cliente, com e-mail opcional para receber o comprovante
DROP FUNCTION IF EXISTS public.dp_portal_confirmar(text);
CREATE OR REPLACE FUNCTION public.dp_portal_confirmar(p_token text, p_email text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_email text := lower(nullif(btrim(coalesce(p_email, '')), ''));
BEGIN
  IF v_email IS NOT NULL AND (length(v_email) > 200 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'E-mail inválido';
  END IF;
  UPDATE public.dp_folha_competencias
     SET status = 'preenchido', submitted_at = now(), cliente_email = coalesce(v_email, cliente_email)
   WHERE token = p_token AND modulo = 'variaveis' AND status IN ('enviado','reaberto');
  IF NOT FOUND THEN RAISE EXCEPTION 'Esta planilha já foi confirmada.'; END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION public.dp_portal_confirmar(text, text) TO anon, authenticated;

-- ─────────────── 3. Rotinas: alerta de atraso ───────────────
ALTER TABLE public.rotinas ADD COLUMN IF NOT EXISTS alerta_atraso_em timestamptz;

-- Mudou o prazo ou reabriu a rotina → pode avisar de novo
CREATE OR REPLACE FUNCTION public.rotinas_reset_alerta_atraso()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.data_vencimento IS DISTINCT FROM OLD.data_vencimento
     OR NEW.data_vencimento_interno IS DISTINCT FROM OLD.data_vencimento_interno
     OR NEW.prazo_interno IS DISTINCT FROM OLD.prazo_interno
     OR NEW.responsavel_id IS DISTINCT FROM OLD.responsavel_id
     OR (OLD.status IN ('concluida','cancelada','nao_aplicavel') AND NEW.status NOT IN ('concluida','cancelada','nao_aplicavel')) THEN
    NEW.alerta_atraso_em := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS rotinas_reset_alerta_atraso ON public.rotinas;
CREATE TRIGGER rotinas_reset_alerta_atraso BEFORE UPDATE ON public.rotinas
  FOR EACH ROW EXECUTE FUNCTION public.rotinas_reset_alerta_atraso();

-- Todo dia às 8h30 (Brasília)
DO $$ BEGIN
  PERFORM cron.unschedule('alertar-rotinas-atrasadas-daily');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule(
  'alertar-rotinas-atrasadas-daily',
  '30 11 * * *',
  $$
  SELECT net.http_post(
    url     := 'https://awdfeqxagqplpotjwant.supabase.co/functions/v1/alertar-rotinas-atrasadas',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body    := '{}'::jsonb
  ) AS request_id;
  $$
);

NOTIFY pgrst, 'reload schema';

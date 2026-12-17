-- ═══════════════════════════════════════════════════════════════════
-- Financeiro → Contas a Receber
--   • Importa o relatório de faturamento do mês → gera as contas a receber
--   • Importa o relatório de recebimentos de um período → baixa automática
--   • O que continua em aberto e já venceu fica sinalizado para cobrança
-- Mesmo modelo de acesso do Contas a Pagar: user_id = dono do escritório;
-- a equipe acessa pelo módulo Financeiro, conforme as permissões.
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.contas_receber_importacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('faturamento','recebimentos')),
  arquivo text,
  competencia text,                 -- MM/AAAA (faturamento)
  periodo_inicio date,              -- recebimentos
  periodo_fim date,
  linhas int NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  resumo jsonb,                     -- baixas, parciais, não identificados…
  criado_por uuid DEFAULT auth.uid(),
  criado_por_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.contas_receber (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cliente text NOT NULL,
  documento text,                   -- CNPJ/CPF só com dígitos
  numero text,                      -- nº da nota/fatura/boleto
  competencia text,                 -- MM/AAAA do faturamento
  data_emissao date,
  data_vencimento date NOT NULL,
  valor numeric(14,2) NOT NULL CHECK (valor > 0),
  valor_recebido numeric(14,2) NOT NULL DEFAULT 0,
  data_recebimento date,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','parcial','recebido')),
  baixa_regra text,                 -- como a baixa automática identificou (ou "manual")
  observacao text,
  importacao_id uuid REFERENCES public.contas_receber_importacoes(id) ON DELETE SET NULL,
  baixa_importacao_id uuid REFERENCES public.contas_receber_importacoes(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contas_receber_user_venc_idx ON public.contas_receber (user_id, data_vencimento);
CREATE INDEX IF NOT EXISTS contas_receber_user_status_idx ON public.contas_receber (user_id, status);

CREATE OR REPLACE FUNCTION public.contas_receber_touch()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS contas_receber_touch ON public.contas_receber;
CREATE TRIGGER contas_receber_touch BEFORE UPDATE ON public.contas_receber
  FOR EACH ROW EXECUTE FUNCTION public.contas_receber_touch();

-- Acesso: dono do escritório + equipe com o módulo Financeiro (ou só Contas a Receber)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contas_receber', 'contas_receber_importacoes'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS dono ON public.%I', t);
    EXECUTE format('CREATE POLICY dono ON public.%I FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())', t);
    EXECUTE format('DROP POLICY IF EXISTS equipe_ler ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS equipe_incluir ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS equipe_editar ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS equipe_excluir ON public.%I', t);
    EXECUTE format($p$CREATE POLICY equipe_ler ON public.%I FOR SELECT TO authenticated
      USING (user_id IN (SELECT public.equipe_dono('financeiro', 'ler') UNION SELECT public.equipe_dono('financeiro:contas-receber', 'ler')))$p$, t);
    EXECUTE format($p$CREATE POLICY equipe_incluir ON public.%I FOR INSERT TO authenticated
      WITH CHECK (user_id IN (SELECT public.equipe_dono('financeiro', 'incluir') UNION SELECT public.equipe_dono('financeiro:contas-receber', 'incluir')))$p$, t);
    EXECUTE format($p$CREATE POLICY equipe_editar ON public.%I FOR UPDATE TO authenticated
      USING (user_id IN (SELECT public.equipe_dono('financeiro', 'editar') UNION SELECT public.equipe_dono('financeiro:contas-receber', 'editar')))
      WITH CHECK (user_id IN (SELECT public.equipe_dono('financeiro', 'editar') UNION SELECT public.equipe_dono('financeiro:contas-receber', 'editar')))$p$, t);
    EXECUTE format($p$CREATE POLICY equipe_excluir ON public.%I FOR DELETE TO authenticated
      USING (user_id IN (SELECT public.equipe_dono('financeiro', 'excluir') UNION SELECT public.equipe_dono('financeiro:contas-receber', 'excluir')))$p$, t);
    EXECUTE format('DROP TRIGGER IF EXISTS equipe_trava_dono ON public.%I', t);
    EXECUTE format('CREATE TRIGGER equipe_trava_dono BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.equipe_trava_dono()', t);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

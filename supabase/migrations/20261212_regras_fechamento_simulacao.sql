-- ═══════════════════════════════════════════════════════════════════
-- Fiscal · Apuração
-- 1. Regras de receita por empresa (ou gerais), com mês de início
-- 2. Encerramento do mês (Lucro Presumido e Lucro Real)
-- 3. Opções da empresa e premissas da simulação com o Simples
-- 4. Ville Maragogi: ISS 3,5% e PIS/COFINS do monofásico desde abril/2026
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

-- 1. empresa_id vazio = vale para todas as empresas do escritório
CREATE TABLE IF NOT EXISTS public.fiscal_regras_receita (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid REFERENCES public.empresas(id) ON DELETE CASCADE,
  receita text NOT NULL,                       -- rec_servicos, rec_monofasico… ou o id do tipo de receita
  inicio text NOT NULL CHECK (inicio ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  presuncao_irpj numeric NOT NULL CHECK (presuncao_irpj BETWEEN 0 AND 1),
  presuncao_csll numeric NOT NULL CHECK (presuncao_csll BETWEEN 0 AND 1),
  aliquota_pis numeric NOT NULL CHECK (aliquota_pis BETWEEN 0 AND 1),
  aliquota_cofins numeric NOT NULL CHECK (aliquota_cofins BETWEEN 0 AND 1),
  aliquota_iss numeric CHECK (aliquota_iss BETWEEN 0 AND 1),  -- vazio = ISS da empresa
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_regras_receita_unica ON public.fiscal_regras_receita
  (escritorio_id, COALESCE(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid), receita, inicio);

-- 2. Um registro = mês encerrado; "valores" guarda os impostos da hora do encerramento
CREATE TABLE IF NOT EXISTS public.fiscal_fechamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  regime text NOT NULL CHECK (regime IN ('lp', 'lr')),
  ano int NOT NULL,
  mes int NOT NULL CHECK (mes BETWEEN 1 AND 12),
  valores jsonb,
  encerrado_por uuid DEFAULT auth.uid(),
  encerrado_por_nome text,
  encerrado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, regime, ano, mes)
);
CREATE INDEX IF NOT EXISTS fiscal_fechamentos_ano_idx ON public.fiscal_fechamentos(escritorio_id, regime, ano);

-- 3.
CREATE TABLE IF NOT EXISTS public.fiscal_config_lp (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  majora_irpj boolean NOT NULL DEFAULT true,
  majora_csll boolean NOT NULL DEFAULT false,
  simulacao jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fiscal_regras_receita','fiscal_fechamentos','fiscal_config_lp'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_escritorio', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (escritorio_id = public.dp_escritorio_id()) WITH CHECK (escritorio_id = public.dp_escritorio_id())', t || '_escritorio', t);
  END LOOP;
END $$;

-- 4. Conforme a planilha "VILLE MARAGOGI 2026"
UPDATE public.empresas SET aliquota_iss = 0.035 WHERE razao_social ILIKE 'VILLE MARAGOGI%';
INSERT INTO public.fiscal_regras_receita
  (escritorio_id, empresa_id, receita, inicio, presuncao_irpj, presuncao_csll, aliquota_pis, aliquota_cofins, aliquota_iss)
SELECT e.user_id, e.id, 'rec_monofasico', '2026-04', 0.08, 0.12, 0.00065, 0.003, 0
  FROM public.empresas e
 WHERE e.razao_social ILIKE 'VILLE MARAGOGI%'
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

SELECT razao_social, aliquota_iss FROM public.empresas WHERE razao_social ILIKE 'VILLE MARAGOGI%';

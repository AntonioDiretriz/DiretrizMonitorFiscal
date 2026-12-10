-- ═══════════════════════════════════════════════════════════════════
-- Fiscal
-- 1. Tipos de receita com regra própria (ex.: Royalties, sem ISS)
-- 2. Apuração do Lucro Real (IRPJ/CSLL anual por estimativa, com
--    balancete de suspensão/redução)
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

-- ─────────────── 1. Tipos de receita ───────────────
CREATE TABLE IF NOT EXISTS public.fiscal_tipos_receita (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  nome text NOT NULL CHECK (btrim(nome) <> ''),
  presuncao_irpj numeric NOT NULL DEFAULT 0.32 CHECK (presuncao_irpj BETWEEN 0 AND 1),
  presuncao_csll numeric NOT NULL DEFAULT 0.32 CHECK (presuncao_csll BETWEEN 0 AND 1),
  incide_pis boolean NOT NULL DEFAULT true,
  incide_cofins boolean NOT NULL DEFAULT true,
  incide_iss boolean NOT NULL DEFAULT true,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (escritorio_id, nome)
);

-- Valor mensal de cada tipo por empresa
CREATE TABLE IF NOT EXISTS public.fiscal_receitas_tipo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  tipo_id uuid NOT NULL REFERENCES public.fiscal_tipos_receita(id),
  ano int NOT NULL,
  mes int NOT NULL CHECK (mes BETWEEN 1 AND 12),
  valor numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, ano, mes, tipo_id)
);
CREATE INDEX IF NOT EXISTS fiscal_receitas_tipo_escritorio_idx ON public.fiscal_receitas_tipo(escritorio_id, ano);

-- ─────────────── 2. Lucro Real ───────────────
CREATE TABLE IF NOT EXISTS public.fiscal_apuracao_lr (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  ano int NOT NULL,
  mes int NOT NULL CHECK (mes BETWEEN 1 AND 12),
  lucro numeric,                              -- vazio = mês ainda não apurado
  adicoes numeric NOT NULL DEFAULT 0,
  exclusoes numeric NOT NULL DEFAULT 0,
  incentivos numeric NOT NULL DEFAULT 0,
  refeicoes_pat numeric NOT NULL DEFAULT 0,
  irrf numeric NOT NULL DEFAULT 0,
  irrf_publico numeric NOT NULL DEFAULT 0,
  csll_retida numeric NOT NULL DEFAULT 0,
  csll_retida_publico numeric NOT NULL DEFAULT 0,
  irpj_pago numeric NOT NULL DEFAULT 0,
  irpj_perdcomp numeric NOT NULL DEFAULT 0,
  csll_pago numeric NOT NULL DEFAULT 0,
  csll_perdcomp numeric NOT NULL DEFAULT 0,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, ano, mes)
);
CREATE INDEX IF NOT EXISTS fiscal_apuracao_lr_escritorio_idx ON public.fiscal_apuracao_lr(escritorio_id, ano);

-- Saldos de anos anteriores a compensar (limite de 30% do lucro)
CREATE TABLE IF NOT EXISTS public.fiscal_apuracao_lr_ano (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  ano int NOT NULL,
  prejuizo_fiscal numeric NOT NULL DEFAULT 0 CHECK (prejuizo_fiscal >= 0),
  base_negativa_csll numeric NOT NULL DEFAULT 0 CHECK (base_negativa_csll >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, ano)
);

-- ─────────────── Acesso: só o próprio escritório ───────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fiscal_tipos_receita','fiscal_receitas_tipo','fiscal_apuracao_lr','fiscal_apuracao_lr_ano'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_escritorio', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (escritorio_id = public.dp_escritorio_id()) WITH CHECK (escritorio_id = public.dp_escritorio_id())', t || '_escritorio', t);
  END LOOP;
END $$;

-- Já deixa o tipo "Royalties" criado: serviço 32%, com PIS/COFINS e sem ISS
INSERT INTO public.fiscal_tipos_receita (escritorio_id, nome, presuncao_irpj, presuncao_csll, incide_pis, incide_cofins, incide_iss)
SELECT DISTINCT e.user_id, 'Royalties', 0.32, 0.32, true, true, false
  FROM public.empresas e
 WHERE e.user_id IN (SELECT id FROM auth.users)
ON CONFLICT (escritorio_id, nome) DO NOTHING;

-- Libera o Lucro Real para quem já usa a apuração do Lucro Presumido
UPDATE public.usuarios_perfil
   SET modulos = array_append(modulos, 'fiscal:apuracao-lr')
 WHERE 'fiscal:apuracao-lp' = ANY(COALESCE(modulos, '{}'))
   AND NOT ('fiscal:apuracao-lr' = ANY(COALESCE(modulos, '{}')));

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Variáveis da Folha / VR → importar a planilha do cliente do jeito que vier
--   Regra de colunas por empresa + módulo + setor: o DP diz uma vez o que é
--   cada coluna (código, nome, rubrica) e as próximas planilhas entram sozinhas.
--   colunas = [{"cabecalho":"MATRICULA","indice":1,"papel":"codigo"},
--              {"cabecalho":"TOTAL","indice":7,"papel":"rubrica","rubricaNome":"VALE REFEIÇÃO","rubricaCodigo":"0253"}]
-- Pode rodar mais de uma vez. Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.dp_folha_modelos_importacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  modulo text NOT NULL CHECK (modulo IN ('variaveis','vr')),
  departamento text NOT NULL DEFAULT '',
  aba text NOT NULL DEFAULT '',
  linha_cabecalho int NOT NULL DEFAULT 1 CHECK (linha_cabecalho >= 1),
  pular_sem_codigo boolean NOT NULL DEFAULT true,
  colunas jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(colunas) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, modulo, departamento)
);

-- Setor igual ao da competência (maiúsculas, sem espaços sobrando)
CREATE OR REPLACE FUNCTION public.dp_folha_modelos_normaliza()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.departamento := upper(btrim(coalesce(NEW.departamento, '')));
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dp_folha_modelos_normaliza ON public.dp_folha_modelos_importacao;
CREATE TRIGGER dp_folha_modelos_normaliza BEFORE INSERT OR UPDATE ON public.dp_folha_modelos_importacao
  FOR EACH ROW EXECUTE FUNCTION public.dp_folha_modelos_normaliza();

ALTER TABLE public.dp_folha_modelos_importacao ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "dp_folha_modelos_equipe" ON public.dp_folha_modelos_importacao;
CREATE POLICY "dp_folha_modelos_equipe" ON public.dp_folha_modelos_importacao FOR ALL TO authenticated
  USING (escritorio_id = public.dp_escritorio_id())
  WITH CHECK (escritorio_id = public.dp_escritorio_id());

NOTIFY pgrst, 'reload schema';

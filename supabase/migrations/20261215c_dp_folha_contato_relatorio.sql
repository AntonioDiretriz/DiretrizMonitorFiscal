-- ═══════════════════════════════════════════════════════════════════
-- Variáveis da Folha / VR — e-mail do responsável pelo arquivo
--   • Cadastro do e-mail do contato do cliente por empresa + setor (+ módulo).
--     Vale para todas as competências daquela empresa/setor.
--   • Quando o DP gera o Excel, a planilha vai anexada para esse e-mail
--     (função enviar-relatorio-folha). O último envio fica registrado
--     na competência.
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.dp_folha_contatos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escritorio_id uuid NOT NULL DEFAULT public.dp_escritorio_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  empresa_id uuid NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  modulo text NOT NULL CHECK (modulo IN ('variaveis','vr')),
  departamento text NOT NULL DEFAULT '',
  emails text NOT NULL,            -- um ou mais, separados por vírgula
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, modulo, departamento)
);

-- Setor sempre em maiúsculas e sem espaços sobrando (igual à competência)
CREATE OR REPLACE FUNCTION public.dp_folha_contatos_normaliza()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.departamento := upper(btrim(coalesce(NEW.departamento, '')));
  NEW.emails := lower(regexp_replace(btrim(NEW.emails), '\s*[,;]\s*', ', ', 'g'));
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dp_folha_contatos_normaliza ON public.dp_folha_contatos;
CREATE TRIGGER dp_folha_contatos_normaliza BEFORE INSERT OR UPDATE ON public.dp_folha_contatos
  FOR EACH ROW EXECUTE FUNCTION public.dp_folha_contatos_normaliza();

ALTER TABLE public.dp_folha_contatos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "dp_folha_contatos_equipe" ON public.dp_folha_contatos;
CREATE POLICY "dp_folha_contatos_equipe" ON public.dp_folha_contatos FOR ALL TO authenticated
  USING (escritorio_id = public.dp_escritorio_id())
  WITH CHECK (escritorio_id = public.dp_escritorio_id());

-- Registro do último envio do relatório
ALTER TABLE public.dp_folha_competencias
  ADD COLUMN IF NOT EXISTS relatorio_enviado_em timestamptz,
  ADD COLUMN IF NOT EXISTS relatorio_enviado_para text;

NOTIFY pgrst, 'reload schema';

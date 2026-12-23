-- ═══════════════════════════════════════════════════════════════════
-- Cadastro da empresa → marcação de Variáveis da Folha / VR
--   As telas de Variáveis da Folha e VR mostram só as empresas marcadas.
--   Enquanto nenhuma empresa estiver marcada num módulo, a tela mostra todas.
--   Na primeira execução, quem já tem competência no módulo começa marcado.
-- Pode rodar mais de uma vez (a marcação inicial só acontece na primeira).
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'empresas' AND column_name = 'dp_variaveis') THEN
    ALTER TABLE public.empresas ADD COLUMN dp_variaveis boolean NOT NULL DEFAULT false;
    UPDATE public.empresas e SET dp_variaveis = true
     WHERE EXISTS (SELECT 1 FROM public.dp_folha_competencias c WHERE c.empresa_id = e.id AND c.modulo = 'variaveis');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'empresas' AND column_name = 'dp_vr') THEN
    ALTER TABLE public.empresas ADD COLUMN dp_vr boolean NOT NULL DEFAULT false;
    UPDATE public.empresas e SET dp_vr = true
     WHERE EXISTS (SELECT 1 FROM public.dp_folha_competencias c WHERE c.empresa_id = e.id AND c.modulo = 'vr');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

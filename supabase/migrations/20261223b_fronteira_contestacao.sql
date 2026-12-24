-- ═══════════════════════════════════════════════════════════════════
-- Fronteira ICMS → relatório de contestação (conteúdo do Laurindo, visual DIZ)
-- Ao salvar a auditoria no histórico, cada nota grava o registro do extrato e o que a
-- equipe decidiu contestar (motivo na SEFAZ, por que contestar e texto da Descrição).
-- A sessão grava o vencimento do extrato (prazo de pagamento no relatório).
-- Auditorias salvas antes usam a sugestão automática pelos itens dos XMLs.
-- Pode rodar mais de uma vez. Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.ff_conferencia_notas
  ADD COLUMN IF NOT EXISTS registro text,
  ADD COLUMN IF NOT EXISTS contestar boolean,
  ADD COLUMN IF NOT EXISTS motivo_sefaz text,
  ADD COLUMN IF NOT EXISTS motivo_resumo text,
  ADD COLUMN IF NOT EXISTS texto_descricao text;

ALTER TABLE public.ff_sessoes_auditoria
  ADD COLUMN IF NOT EXISTS numero_extrato text,
  ADD COLUMN IF NOT EXISTS data_vencimento date;

NOTIFY pgrst, 'reload schema';

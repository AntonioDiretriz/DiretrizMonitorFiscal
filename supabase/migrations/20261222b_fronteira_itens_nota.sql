-- ═══════════════════════════════════════════════════════════════════
-- Fronteira ICMS → relatório em PDF com análise por NCM
-- A Plataforma não guarda os XMLs da auditoria. Ao salvar no histórico, cada nota
-- passa a gravar os próprios itens (NCM, produto, valor e ICMS por item, quando há):
--   {"calculada": true, "itens": [{"ncm": "84212300", "descricao": "...", "valor": 100, "icms": null}]}
-- O relatório lê daqui, sem gravar nada. Auditorias salvas antes ficam sem a análise.
-- Pode rodar mais de uma vez. Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.ff_conferencia_notas ADD COLUMN IF NOT EXISTS itens_xml jsonb;
NOTIFY pgrst, 'reload schema';

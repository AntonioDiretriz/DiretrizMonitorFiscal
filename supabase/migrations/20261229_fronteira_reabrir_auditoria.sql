-- ═══════════════════════════════════════════════════════════════════
-- Fronteira ICMS → reabrir uma auditoria salva para corrigir
-- Ao salvar no histórico, o extrato SEFAZ e os XMLs ficam guardados no bucket privado
-- ff-auditorias (uma pasta por escritório) e a sessão grava onde estão (coluna arquivos).
-- No histórico, o botão "Reabrir" carrega esses arquivos na tela de auditoria.
-- Pode rodar mais de uma vez. Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════
ALTER TABLE public.ff_sessoes_auditoria ADD COLUMN IF NOT EXISTS arquivos jsonb;

INSERT INTO storage.buckets (id, name, public)
VALUES ('ff-auditorias', 'ff-auditorias', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "ff_auditorias_ler" ON storage.objects;
CREATE POLICY "ff_auditorias_ler" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'ff-auditorias' AND (storage.foldername(name))[1] = public.dp_escritorio_id()::text);
DROP POLICY IF EXISTS "ff_auditorias_enviar" ON storage.objects;
CREATE POLICY "ff_auditorias_enviar" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'ff-auditorias' AND (storage.foldername(name))[1] = public.dp_escritorio_id()::text);
DROP POLICY IF EXISTS "ff_auditorias_atualizar" ON storage.objects;
CREATE POLICY "ff_auditorias_atualizar" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'ff-auditorias' AND (storage.foldername(name))[1] = public.dp_escritorio_id()::text)
  WITH CHECK (bucket_id = 'ff-auditorias' AND (storage.foldername(name))[1] = public.dp_escritorio_id()::text);
DROP POLICY IF EXISTS "ff_auditorias_apagar" ON storage.objects;
CREATE POLICY "ff_auditorias_apagar" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'ff-auditorias' AND (storage.foldername(name))[1] = public.dp_escritorio_id()::text);

NOTIFY pgrst, 'reload schema';

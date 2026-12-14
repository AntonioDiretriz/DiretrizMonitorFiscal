-- ═══════════════════════════════════════════════════════════════════
-- Checklists personalizados
-- 1. Modelos de checklist do escritório (com itens)
-- 2. Modelo ligado a um tipo de rotina é aplicado sozinho
--    a toda rotina nova desse tipo (manual, por perfil ou automática)
-- 3. aplicar_checklist(): aplica um modelo a uma rotina existente
-- Depende de 20261215_rotinas_visibilidade.sql (rode aquele antes).
-- Execute no Supabase → SQL Editor
-- ═══════════════════════════════════════════════════════════════════

-- 1. Tabelas
CREATE TABLE IF NOT EXISTS public.checklist_modelos (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, -- escritório (dono)
  nome         text NOT NULL,
  tipo_rotina  text,          -- se preenchido, aplica sozinho às rotinas deste tipo
  departamento text,
  ativo        boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.checklist_modelo_itens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modelo_id  uuid NOT NULL REFERENCES public.checklist_modelos(id) ON DELETE CASCADE,
  nome       text NOT NULL,
  ordem      integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_checklist_modelos_user ON public.checklist_modelos(user_id);
CREATE INDEX IF NOT EXISTS idx_checklist_itens_modelo ON public.checklist_modelo_itens(modelo_id, ordem);
-- Um único modelo automático ativo por tipo de rotina no escritório
CREATE UNIQUE INDEX IF NOT EXISTS uq_checklist_modelo_tipo
  ON public.checklist_modelos(user_id, lower(tipo_rotina))
  WHERE tipo_rotina IS NOT NULL AND ativo;

CREATE OR REPLACE FUNCTION public.checklist_modelos_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_checklist_modelos_updated_at ON public.checklist_modelos;
CREATE TRIGGER trg_checklist_modelos_updated_at BEFORE UPDATE ON public.checklist_modelos
  FOR EACH ROW EXECUTE FUNCTION public.checklist_modelos_updated_at();

-- Regras: a equipe toda lê; dono, administradores e gerentes editam
ALTER TABLE public.checklist_modelos      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checklist_modelo_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS modelos_ler     ON public.checklist_modelos;
DROP POLICY IF EXISTS modelos_gerir   ON public.checklist_modelos;
DROP POLICY IF EXISTS itens_ler       ON public.checklist_modelo_itens;
DROP POLICY IF EXISTS itens_gerir     ON public.checklist_modelo_itens;

CREATE POLICY modelos_ler ON public.checklist_modelos FOR SELECT TO authenticated
  USING (user_id = (SELECT public.rotinas_escritorio()));
CREATE POLICY modelos_gerir ON public.checklist_modelos FOR ALL TO authenticated
  USING      (user_id = (SELECT public.rotinas_escritorio()) AND (SELECT public.rotinas_ve_todas()))
  WITH CHECK (user_id = (SELECT public.rotinas_escritorio()) AND (SELECT public.rotinas_ve_todas()));

CREATE POLICY itens_ler ON public.checklist_modelo_itens FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.checklist_modelos m WHERE m.id = modelo_id));
CREATE POLICY itens_gerir ON public.checklist_modelo_itens FOR ALL TO authenticated
  USING      (EXISTS (SELECT 1 FROM public.checklist_modelos m WHERE m.id = modelo_id) AND (SELECT public.rotinas_ve_todas()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.checklist_modelos m WHERE m.id = modelo_id) AND (SELECT public.rotinas_ve_todas()));

-- 2. Aplica sozinho o modelo do tipo a cada rotina nova
CREATE OR REPLACE FUNCTION public.rotinas_checklist_automatico()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.rotinas_tarefas (rotina_id, user_id, nome, ordem)
  SELECT NEW.id, NEW.user_id, i.nome, i.ordem
    FROM public.checklist_modelos m
    JOIN public.checklist_modelo_itens i ON i.modelo_id = m.id
   WHERE m.user_id = NEW.user_id
     AND m.ativo
     AND m.tipo_rotina IS NOT NULL
     AND lower(m.tipo_rotina) = lower(NEW.tipo)
   ORDER BY i.ordem;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_rotinas_checklist_automatico ON public.rotinas;
CREATE TRIGGER trg_rotinas_checklist_automatico AFTER INSERT ON public.rotinas
  FOR EACH ROW EXECUTE FUNCTION public.rotinas_checklist_automatico();

-- 3. Aplica um modelo a uma rotina (pula itens que ela já tem). Respeita as regras de acesso.
CREATE OR REPLACE FUNCTION public.aplicar_checklist(p_rotina_id uuid, p_modelo_id uuid)
RETURNS integer LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_base integer; v_n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.rotinas WHERE id = p_rotina_id) THEN
    RAISE EXCEPTION 'Rotina não encontrada ou sem acesso';
  END IF;
  SELECT COALESCE(max(ordem) + 1, 0) INTO v_base FROM public.rotinas_tarefas WHERE rotina_id = p_rotina_id;
  INSERT INTO public.rotinas_tarefas (rotina_id, user_id, nome, ordem)
  SELECT p_rotina_id, auth.uid(), i.nome, v_base + i.ordem
    FROM public.checklist_modelo_itens i
   WHERE i.modelo_id = p_modelo_id
     AND NOT EXISTS (SELECT 1 FROM public.rotinas_tarefas t
                      WHERE t.rotina_id = p_rotina_id AND lower(trim(t.nome)) = lower(trim(i.nome)));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

REVOKE EXECUTE ON FUNCTION public.aplicar_checklist(uuid, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.aplicar_checklist(uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Conferência
SELECT 'checklist_modelos' AS tabela, count(*) FROM public.checklist_modelos
UNION ALL SELECT 'checklist_modelo_itens', count(*) FROM public.checklist_modelo_itens;

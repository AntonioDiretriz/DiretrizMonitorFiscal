import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

// Tabelas da migração 20261215b_checklist_modelos (ainda fora dos tipos gerados).
const db = supabase as any;

export interface ChecklistItem { id?: string; nome: string; ordem: number }

export interface ChecklistModelo {
  id: string;
  user_id: string;
  nome: string;
  tipo_rotina: string | null;
  departamento: string | null;
  ativo: boolean;
  created_at: string;
  updated_at: string;
  itens: ChecklistItem[];
}

export interface ChecklistModeloInput {
  id?: string;
  nome: string;
  tipo_rotina: string | null;
  departamento: string | null;
  ativo: boolean;
  itens: string[];
}

/** Dono, administrador e gerente de rotinas editam modelos (mesma regra do banco). */
export function usePodeGerirChecklists() {
  const { isAdmin, papelRotinas } = useAuth();
  return isAdmin || papelRotinas === "gerente";
}

export function useChecklistModelos() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["checklist_modelos", user?.id],
    queryFn: async () => {
      const { data, error } = await db
        .from("checklist_modelos")
        .select("*, itens:checklist_modelo_itens(id, nome, ordem)")
        .order("nome");
      if (error) throw error;
      return ((data ?? []) as ChecklistModelo[]).map(m => ({
        ...m,
        itens: [...(m.itens ?? [])].sort((a, b) => a.ordem - b.ordem),
      }));
    },
    enabled: !!user,
  });
}

/** Cria ou atualiza um modelo; os itens são regravados na ordem da lista. */
export function useSalvarChecklistModelo() {
  const qc = useQueryClient();
  const { user, ownerUserId } = useAuth();
  return useMutation({
    mutationFn: async (m: ChecklistModeloInput) => {
      const campos = {
        nome: m.nome.trim(),
        tipo_rotina: m.tipo_rotina?.trim().toLowerCase() || null,
        departamento: m.departamento || null,
        ativo: m.ativo,
      };
      let id = m.id;
      if (id) {
        const { error } = await db.from("checklist_modelos").update(campos).eq("id", id);
        if (error) throw error;
        const { error: e2 } = await db.from("checklist_modelo_itens").delete().eq("modelo_id", id);
        if (e2) throw e2;
      } else {
        const { data, error } = await db.from("checklist_modelos")
          .insert({ ...campos, user_id: ownerUserId ?? user!.id }).select("id").single();
        if (error) throw error;
        id = data.id as string;
      }
      const itens = m.itens.map(s => s.trim()).filter(Boolean).map((nome, ordem) => ({ modelo_id: id, nome, ordem }));
      if (itens.length) {
        const { error } = await db.from("checklist_modelo_itens").insert(itens);
        if (error) throw error;
      }
      return id!;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["checklist_modelos"] }),
  });
}

export function useExcluirChecklistModelo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from("checklist_modelos").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["checklist_modelos"] }),
  });
}

/** Aplica um modelo a uma rotina existente; devolve quantos itens entraram. */
export function useAplicarChecklist() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ rotina_id, modelo_id }: { rotina_id: string; modelo_id: string }) => {
      const { data, error } = await db.rpc("aplicar_checklist", { p_rotina_id: rotina_id, p_modelo_id: modelo_id });
      if (error) throw error;
      return (data ?? 0) as number;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rotinas_tarefas"] }),
  });
}

/** Mensagem amigável quando a migração ainda não foi rodada no Supabase. */
export function erroChecklist(err: any): string {
  const msg = String(err?.message ?? err ?? "");
  if (/checklist_modelo|aplicar_checklist|schema cache|does not exist/i.test(msg)) {
    return "Os modelos de checklist ainda não foram ativados no banco (falta rodar a migração 20261215b_checklist_modelos).";
  }
  return msg;
}

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

// ── Types ─────────────────────────────────────────────────────────────────────

export type RotinaEtapa = "preparar" | "revisar" | "enviar" | "concluido";

export type RotinaStatus =
  | "pendente"
  | "em_preparacao"
  | "em_revisao"
  | "aguardando_cliente"
  | "aguardando_sistema"
  | "devolvida"
  | "pronta_envio"
  | "concluida"
  | "em_risco"
  | "atrasada"
  | "cancelada"
  | "nao_aplicavel";

export type RotinaRisco = "baixo" | "medio" | "alto" | "critico";

export type ResponsabilidadeErro =
  | "escritorio" | "cliente" | "sistema" | "governo";

export type TarefaStatus = "pendente" | "em_andamento" | "concluida" | "bloqueada";

export interface Rotina {
  id: string;
  user_id: string;
  empresa_id: string | null;
  catalogo_id: string | null;
  titulo: string;
  tipo: string;
  competencia: string | null;
  data_vencimento: string;
  data_vencimento_interno: string | null;
  prazo_interno: string | null;
  responsavel_id: string | null;
  revisor_id: string | null;
  etapa: RotinaEtapa;
  status: RotinaStatus;
  risco: RotinaRisco;
  responsabilidade_erro: ResponsabilidadeErro | null;
  valor: number | null;
  observacao: string | null;
  contas_pagar_id: string | null;
  origem: string;
  criado_por?: string | null; // migração 20261215_rotinas_visibilidade
  created_at: string;
  updated_at: string;
  // joins
  empresas?: { razao_social: string } | null;
  responsavel?: { nome: string; email: string } | null;
  revisor?: { nome: string; email: string } | null;
}

export interface RotinaInsert {
  empresa_id?: string | null;
  catalogo_id?: string | null;
  titulo: string;
  tipo: string;
  competencia?: string | null;
  data_vencimento: string;
  data_vencimento_interno?: string | null;
  prazo_interno?: string | null;
  responsavel_id?: string | null;
  revisor_id?: string | null;
  valor?: number | null;
  observacao?: string | null;
  risco?: RotinaRisco;
  responsabilidade_erro?: ResponsabilidadeErro | null;
}

export interface RotinaTarefa {
  id: string;
  rotina_id: string;
  user_id: string;
  nome: string;
  ordem: number;
  dependente_de: string | null;
  status: TarefaStatus;
  comprovante_url: string | null;
  observacao: string | null;
  data_inicio: string | null;
  data_conclusao: string | null;
  created_at: string;
  updated_at: string;
}

export interface CatalogoObrigacao {
  id: string;
  user_id: string | null;
  nome: string;
  tipo: string;
  descricao: string | null;
  esfera: string;
  regimes: string[];
  periodicidade: string;
  dia_vencimento: number | null;
  meses_offset: number | null;
  margem_seguranca: number;
  sistema: boolean;
  ativo: boolean;
}

export interface RotinaEvidencia {
  id: string;
  rotina_id: string;
  user_id: string;
  tipo: string;
  numero_protocolo: string | null;
  arquivo_url: string | null;
  observacao: string | null;
  created_at: string;
}

export interface RotinaComentario {
  id: string;
  rotina_id: string;
  user_id: string;
  mensagem: string;
  tipo: string;
  created_at: string;
}

// ── Hooks ─────────────────────────────────────────────────────────────────────

export function useRotinas() {
  const { user, perfilId, papelRotinas } = useAuth();
  return useQuery({
    queryKey: ["rotinas", user?.id, perfilId, papelRotinas],
    queryFn: async () => {
      if (!user) return [];
      // Quem vê o quê fica no banco (RLS, migração 20261215_rotinas_visibilidade):
      // dono, administrador e gerente veem todas; os demais, as rotinas em que são
      // responsáveis, revisores ou que criaram.
      const { data, error } = await (supabase as any)
        .from("rotinas")
        .select(`*, empresas(razao_social), responsavel:responsavel_id(nome, email), revisor:revisor_id(nome, email)`)
        .order("data_vencimento", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Rotina[];
    },
    enabled: !!user,
  });
}

export function useCatalogoObrigacoes() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["catalogo_obrigacoes", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data, error } = await supabase
        .from("catalogo_obrigacoes")
        .select("*")
        .eq("ativo", true)
        .or("user_id.is.null,user_id.eq." + user.id)
        .order("nome");
      if (error) throw error;
      return (data ?? []) as CatalogoObrigacao[];
    },
    enabled: !!user,
  });
}

export function useRotinaEvidencias(rotinaId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["rotinas_evidencias", rotinaId],
    queryFn: async () => {
      if (!rotinaId || !user) return [];
      const { data, error } = await supabase
        .from("rotinas_evidencias").select("*").eq("rotina_id", rotinaId).order("created_at");
      if (error) throw error;
      return (data ?? []) as RotinaEvidencia[];
    },
    enabled: !!rotinaId && !!user,
  });
}

export function useRotinaComentarios(rotinaId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["rotinas_comentarios", rotinaId],
    queryFn: async () => {
      if (!rotinaId || !user) return [];
      const { data, error } = await supabase
        .from("rotinas_comentarios").select("*").eq("rotina_id", rotinaId).order("created_at");
      if (error) throw error;
      return (data ?? []) as RotinaComentario[];
    },
    enabled: !!rotinaId && !!user,
  });
}

export function useRotinaTarefas(rotinaId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["rotinas_tarefas", rotinaId],
    queryFn: async () => {
      if (!rotinaId || !user) return [];
      const { data, error } = await supabase
        .from("rotinas_tarefas").select("*").eq("rotina_id", rotinaId).order("ordem");
      if (error) throw error;
      return (data ?? []) as RotinaTarefa[];
    },
    enabled: !!rotinaId && !!user,
  });
}

/** Cria a rotina no escritório do dono (não no login do membro) e devolve o id. */
export function useCreateRotina() {
  const queryClient = useQueryClient();
  const { user, ownerUserId } = useAuth();
  return useMutation({
    mutationFn: async ({ checklist_modelo_id, ...payload }: RotinaInsert & { checklist_modelo_id?: string | null }) => {
      const { data, error } = await (supabase as any)
        .from("rotinas")
        .insert({ ...payload, user_id: ownerUserId ?? user!.id })
        .select("id")
        .single();
      if (error) throw error;
      const id = (data as { id: string }).id;
      if (checklist_modelo_id) {
        const { error: e2 } = await (supabase as any).rpc("aplicar_checklist", { p_rotina_id: id, p_modelo_id: checklist_modelo_id });
        if (e2) throw e2;
      }
      return id;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["rotinas"] });
      queryClient.invalidateQueries({ queryKey: ["rotinas_tarefas"] });
    },
  });
}

export function useUpdateRotina() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: Partial<Rotina> & { id: string }) => {
      const { error } = await supabase.from("rotinas").update(payload).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rotinas"] }),
  });
}

export function useDeleteRotina() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("rotinas").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rotinas"] }),
  });
}

export function useCreateTarefa() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (payload: {
      rotina_id: string;
      nome: string;
      ordem?: number;
      dependente_de?: string | null;
      observacao?: string;
    }) => {
      const { error } = await supabase.from("rotinas_tarefas").insert({ ...payload, user_id: user!.id });
      if (error) throw error;
    },
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ["rotinas_tarefas", v.rotina_id] }),
  });
}

export function useUpdateTarefa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, rotina_id, ...payload }: Partial<RotinaTarefa> & { id: string; rotina_id: string }) => {
      const { error } = await supabase.from("rotinas_tarefas").update(payload).eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ["rotinas_tarefas", v.rotina_id] }),
  });
}

export function useDeleteTarefa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, rotina_id }: { id: string; rotina_id: string }) => {
      const { error } = await supabase.from("rotinas_tarefas").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ["rotinas_tarefas", v.rotina_id] }),
  });
}

export function useCreateEvidencia() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (payload: {
      rotina_id: string; tipo: string;
      numero_protocolo?: string; arquivo_url?: string; observacao?: string;
    }) => {
      const { error } = await supabase.from("rotinas_evidencias").insert({ ...payload, user_id: user!.id });
      if (error) throw error;
    },
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ["rotinas_evidencias", v.rotina_id] }),
  });
}

export function useCreateComentario() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (payload: { rotina_id: string; mensagem: string; tipo?: string }) => {
      const { error } = await supabase.from("rotinas_comentarios").insert({
        rotina_id: payload.rotina_id, mensagem: payload.mensagem,
        tipo: payload.tipo ?? "comentario", user_id: user!.id,
      });
      if (error) throw error;
    },
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ["rotinas_comentarios", v.rotina_id] }),
  });
}

// ── Geração Automática ────────────────────────────────────────────────────────

export function useGerarObrigacoes() {
  const queryClient = useQueryClient();
  const { user, ownerUserId } = useAuth();
  return useMutation({
    mutationFn: async ({ empresa_id, competencia }: { empresa_id: string; competencia: string }) => {
      const { data, error } = await supabase.rpc("gerar_obrigacoes", {
        p_user_id: ownerUserId ?? user!.id,
        p_empresa_id: empresa_id,
        p_competencia: competencia,
      });
      if (error) throw error;
      return data as number;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["rotinas"] }),
  });
}

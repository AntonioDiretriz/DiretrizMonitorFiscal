import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { db as supabase } from "@/lib/dp/db";
import type { Json } from "@/integrations/supabase/types";
import { agruparPorNcm, type ItemDaEmpresa, type VinculoLinha } from "@/lib/fronteira/empresa-ncm-calculo";
import type { LogicaDoItem, VinculoNcmCalculo } from "@/lib/fronteira/resolver-calculo-item";

export const chaveVinculos = (empresaId: string) => ["empresa-ncm-calculo", empresaId] as const;

/** Lê todas as linhas de uma consulta, em páginas de 1.000 (limite padrão da API). */
async function todasAsLinhas<T>(
  pagina: (
    de: number,
    ate: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const linhas: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await pagina(de, de + 999);
    if (error) throw new Error(error.message);
    linhas.push(...(data ?? []));
    if ((data ?? []).length < 1000) return linhas;
  }
}

export const hojeISO = () => new Date().toISOString().slice(0, 10);

/** AAAA-MM-DD → DD/MM/AAAA, sem passar por Date (evita mudar o dia pelo fuso). */
export const fmtData = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

export function useLogicas() {
  return useQuery({
    queryKey: ["logicas-calculo-vinculo"],
    queryFn: async (): Promise<LogicaDoItem[]> => {
      const { data, error } = await supabase
        .from("ff_logicas_calculo")
        .select("id, nome, ativa, formula_codigo, parametros, fluxo")
        .order("nome");
      if (error) throw error;
      return (data ?? []) as unknown as LogicaDoItem[];
    },
    staleTime: 60_000,
  });
}

export function useVinculos(empresaId: string | null) {
  return useQuery({
    queryKey: chaveVinculos(empresaId ?? ""),
    enabled: !!empresaId,
    queryFn: async (): Promise<VinculoLinha[]> =>
      (await todasAsLinhas((de, ate) =>
        supabase
          .from("ff_empresa_ncm_calculo")
          .select("*")
          .eq("empresa_id", empresaId!)
          .order("id")
          .range(de, ate),
      )) as unknown as VinculoLinha[],
  });
}

/** Itens das notas da empresa (NCM, nota e valor) para os totais por NCM. */
export function useItensDaEmpresa(empresaId: string) {
  return useQuery({
    queryKey: ["empresa-ncm-calculo-itens", empresaId],
    queryFn: async (): Promise<ItemDaEmpresa[]> =>
      todasAsLinhas((de, ate) =>
        supabase
          .from("itens_nota_fiscal")
          .select("ncm, descricao, nota_fiscal_id, valor_total_item, notas_fiscais!inner(empresa_id)")
          .eq("notas_fiscais.empresa_id", empresaId)
          .order("id")
          .range(de, ate),
      ),
  });
}

/** Vínculos classificados e em vigor de outras empresas para estes NCMs (sugestões). */
export function useVinculosOutrasEmpresas(empresaId: string, ncms: string[]) {
  return useQuery({
    queryKey: ["empresa-ncm-calculo-outras", empresaId, ncms],
    enabled: ncms.length > 0,
    queryFn: async (): Promise<VinculoNcmCalculo[]> => {
      const linhas: VinculoNcmCalculo[] = [];
      for (let i = 0; i < ncms.length; i += 200) {
        const { data, error } = await supabase
          .from("ff_empresa_ncm_calculo")
          .select("*")
          .neq("empresa_id", empresaId)
          .eq("status", "CLASSIFICADO")
          .is("vigencia_fim", null)
          .in("ncm", ncms.slice(i, i + 200));
        if (error) throw error;
        linhas.push(...((data ?? []) as unknown as VinculoNcmCalculo[]));
      }
      return linhas;
    },
  });
}

export function useEmpresas() {
  return useQuery({
    queryKey: ["empresas-lista-simples"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("empresas")
        .select("id, razao_social")
        .order("razao_social");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export interface Classificacao {
  status: "CLASSIFICADO" | "SEM_COBRANCA";
  logicaId: string | null;
  parametros: Record<string, unknown>;
  fundamento: string | null;
  /** Início da vigência: usado ao criar um NCM ou ao trocar a lógica de um NCM já classificado. */
  aPartirDe: string;
}

/**
 * Grava a classificação de um NCM da empresa:
 *  - sem linha: cria o vínculo;
 *  - "A classificar": classifica a própria linha (mantém a vigência descoberta);
 *  - já classificado: fecha a vigência atual no dia anterior e cria a nova (sem sobrescrever).
 */
export async function salvarClassificacao(
  empresaId: string,
  ncm: string,
  descricao: string | null,
  atual: VinculoLinha | null,
  c: Classificacao,
  origem: "MANUAL" | "COPIA" = "MANUAL",
): Promise<void> {
  const campos = {
    status: c.status,
    logica_calculo_id: c.status === "CLASSIFICADO" ? c.logicaId : null,
    parametros: (c.status === "CLASSIFICADO" ? c.parametros : {}) as Json,
    fundamento: c.status === "SEM_COBRANCA" ? c.fundamento : null,
  };
  if (!atual) {
    const { error } = await supabase.from("ff_empresa_ncm_calculo").insert({
      empresa_id: empresaId,
      ncm,
      descricao_produto: descricao,
      vigencia_inicio: c.aPartirDe,
      origem,
      ...campos,
    });
    if (error) throw new Error(mensagemDoBanco(error.message));
    return;
  }
  if (atual.status === "A_CLASSIFICAR") {
    const { error } = await supabase
      .from("ff_empresa_ncm_calculo")
      .update({ ...campos, ...(origem === "COPIA" ? { origem } : {}) })
      .eq("id", atual.id);
    if (error) throw new Error(mensagemDoBanco(error.message));
    return;
  }
  const { error } = await supabase.rpc("ff_substituir_vinculo_ncm_calculo", {
    p_vinculo_id: atual.id,
    p_inicio: c.aPartirDe,
    p_status: campos.status,
    p_logica_calculo_id: campos.logica_calculo_id,
    p_parametros: campos.parametros,
    p_fundamento: campos.fundamento,
  } as never);
  if (error) throw new Error(mensagemDoBanco(error.message));
}

/** Corrige as datas de uma vigência existente (validado também no banco). */
export async function corrigirVigencia(id: string, inicio: string, fim: string | null): Promise<void> {
  const { error } = await supabase.rpc("ff_corrigir_vigencia_ncm_calculo", {
    p_id: id,
    p_inicio: inicio,
    p_fim: fim,
  } as never);
  if (error) throw new Error(mensagemDoBanco(error.message));
}

function mensagemDoBanco(msg: string): string {
  if (msg.includes("empresa_ncm_calculo_sem_sobreposicao")) {
    return "Já existe um vínculo deste NCM nesse período. Ajuste a data de início.";
  }
  if (msg.includes("row-level security"))
    return "Só administradores e fiscais podem classificar NCMs.";
  return msg;
}

/** Quantos NCMs da empresa estão "A classificar" hoje (contador no título da aba). */
export function useNcmsAClassificar(empresaId: string): number {
  const { data = [] } = useVinculos(empresaId);
  const hoje = hojeISO();
  return useMemo(
    () => agruparPorNcm(data, hoje).filter((g) => g.atual.status === "A_CLASSIFICAR").length,
    [data, hoje],
  );
}

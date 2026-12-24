// Fornecedores da empresa a partir das notas das auditorias salvas, agrupados pela raiz do
// CNPJ, para cadastrar as montadoras.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Json } from "@/integrations/supabase/types";
import { lerMontadoras, pareceMontadora, type Montadora } from "./mva-origem";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = SupabaseClient<any, "public", any>;

export interface NotaDeFornecedor {
  cnpj: string | null;
  nome: string | null;
  numero: string | null;
  valor: number | null;
}

export interface Fornecedor {
  cnpj_raiz: string;
  nome: string;
  /** CNPJs (filiais) vistos. */
  cnpjs: string[];
  notas: number;
  valor: number;
  sugerida: boolean;
  cadastrada: boolean;
}

/** Agrupa pela raiz do CNPJ; a mesma nota (CNPJ + número) em duas fontes conta uma vez. */
export function agruparFornecedores(
  notas: NotaDeFornecedor[],
  montadoras: Montadora[],
): Fornecedor[] {
  const vistas = new Set<string>();
  const grupos = new Map<
    string,
    { nomes: Map<string, number>; cnpjs: Set<string>; notas: number; valor: number }
  >();
  for (const n of notas) {
    const cnpj = (n.cnpj ?? "").replace(/\D/g, "");
    if (cnpj.length !== 14) continue;
    const numero = String(n.numero ?? "").replace(/^0+/, "");
    const chave = `${cnpj}|${numero}`;
    if (numero && vistas.has(chave)) continue;
    vistas.add(chave);
    const raiz = cnpj.slice(0, 8);
    const g = grupos.get(raiz) ?? { nomes: new Map(), cnpjs: new Set(), notas: 0, valor: 0 };
    const nome = (n.nome ?? "").trim();
    if (nome) g.nomes.set(nome, (g.nomes.get(nome) ?? 0) + 1);
    g.cnpjs.add(cnpj);
    g.notas += 1;
    g.valor += Number(n.valor) || 0;
    grupos.set(raiz, g);
  }
  const cadastradas = new Set(montadoras.map((m) => m.cnpj_raiz));
  return [...grupos.entries()]
    .map(([raiz, g]) => {
      const nome = [...g.nomes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      return {
        cnpj_raiz: raiz,
        nome,
        cnpjs: [...g.cnpjs].sort(),
        notas: g.notas,
        valor: Math.round(g.valor * 100) / 100,
        sugerida: [...g.nomes.keys()].some(pareceMontadora),
        cadastrada: cadastradas.has(raiz),
      };
    })
    .sort((a, b) => Number(b.sugerida) - Number(a.sugerida) || b.valor - a.valor);
}

const PAGINA = 1000;

async function paginar<T>(
  buscar: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const todas: T[] = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await buscar(de, de + PAGINA - 1);
    if (error) throw new Error("Não foi possível ler as notas da empresa");
    todas.push(...(data ?? []));
    if ((data ?? []).length < PAGINA) return todas;
  }
}

/** Lê as notas das auditorias salvas da empresa. */
export async function carregarNotasDeFornecedores(sb: Sb, empresaId: string): Promise<NotaDeFornecedor[]> {
  const sessoes = await paginar<{ id: string }>((de, ate) =>
    sb.from("ff_sessoes_auditoria").select("id").eq("empresa_id", empresaId).order("id").range(de, ate),
  );
  const conferidas: Array<{ cnpj_emitente: string; nome_emitente: string | null; nnf: string; valor_nf: number | null }> = [];
  const ids = sessoes.map((s) => s.id);
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    conferidas.push(
      ...(await paginar<(typeof conferidas)[number]>((de, ate) =>
        sb
          .from("ff_conferencia_notas")
          .select("cnpj_emitente, nome_emitente, nnf, valor_nf")
          .in("sessao_id", lote)
          .order("id")
          .range(de, ate),
      )),
    );
  }
  return conferidas.map((n) => ({ cnpj: n.cnpj_emitente, nome: n.nome_emitente, numero: n.nnf, valor: n.valor_nf }));
}

/**
 * Grava a lista de montadoras em todos os perfis fiscais da empresa (também nos encerrados),
 * para que o recálculo de notas antigas use a mesma lista.
 */
export async function salvarMontadoras(
  sb: Sb,
  empresaId: string,
  montadoras: Montadora[],
): Promise<void> {
  const { data, error } = await sb
    .from("ff_perfis_fiscais")
    .select("id, flags")
    .eq("empresa_id", empresaId);
  if (error) throw new Error("Não foi possível ler o perfil fiscal da empresa");
  if (!data?.length) throw new Error("Cadastre o perfil fiscal da empresa antes das montadoras");
  for (const p of data) {
    const flags = { ...((p.flags ?? {}) as Record<string, unknown>), montadoras };
    const { error: e } = await sb
      .from("ff_perfis_fiscais")
      .update({ flags: flags as unknown as Json })
      .eq("id", p.id);
    if (e) throw new Error("Não foi possível salvar as montadoras no perfil fiscal");
  }
}

export { lerMontadoras };

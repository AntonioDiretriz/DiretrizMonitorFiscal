/** Leitura dos dados de apuração no Supabase (compartilhada pelas telas do Fiscal). */
import { db } from "@/lib/dp/db";
import {
  CAMPOS_ENTRADA, calcularAno, mesVazio, type MesEntrada, type ReceitasTipo, type TipoReceita,
} from "./lucro-presumido";

/** O Supabase devolve no máximo 1000 linhas por consulta: busca em páginas. */
export async function paginar<T>(consulta: (de: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await consulta(de);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function carregarTipos(): Promise<TipoReceita[]> {
  const { data, error } = await db.from("fiscal_tipos_receita")
    .select("id, nome, presuncao_irpj, presuncao_csll, incide_pis, incide_cofins, incide_iss, ativo").order("nome");
  if (error) throw error;
  return ((data ?? []) as TipoReceita[]).map((t) => ({ ...t, presuncao_irpj: Number(t.presuncao_irpj), presuncao_csll: Number(t.presuncao_csll) }));
}

export type LinhaReceitaTipo = { empresa_id: string; ano: number; mes: number; tipo_id: string; valor: number };
type LinhaLP = { empresa_id: string; mes: number } & Record<string, unknown>;

export const extrasVazios = (): ReceitasTipo[] => Array.from({ length: 12 }, () => ({}));

/** Linhas do banco → 12 meses com o valor de cada tipo. */
export function montarExtras(linhas: LinhaReceitaTipo[]): ReceitasTipo[] {
  const out = extrasVazios();
  for (const l of linhas) out[l.mes - 1][l.tipo_id] = Number(l.valor) || 0;
  return out;
}

export function montarMeses(linhas: Record<string, unknown>[]): MesEntrada[] {
  const out = Array.from({ length: 12 }, mesVazio);
  for (const l of linhas) for (const c of CAMPOS_ENTRADA) out[Number(l.mes) - 1][c.key] = Number(l[c.key]) || 0;
  return out;
}

/** Apuração do Lucro Presumido de todas as empresas com lançamentos no ano. */
export async function carregarApuracoesLP(ano: number) {
  const [linhas, receitas, tipos] = await Promise.all([
    paginar<LinhaLP>((de) => db.from("fiscal_apuracao_lp").select("*").eq("ano", ano).order("id").range(de, de + 999)),
    paginar<LinhaReceitaTipo>((de) => db.from("fiscal_receitas_tipo").select("empresa_id, ano, mes, tipo_id, valor").eq("ano", ano).order("id").range(de, de + 999)),
    carregarTipos(),
  ]);
  const agrupar = <T extends { empresa_id: string }>(l: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of l) { const a = m.get(x.empresa_id); if (a) a.push(x); else m.set(x.empresa_id, [x]); }
    return m;
  };
  return { linhas: agrupar(linhas), receitas: agrupar(receitas), tipos };
}

export function calcularEmpresaLP(d: Awaited<ReturnType<typeof carregarApuracoesLP>>, empresaId: string, aliquotaIss: number | null) {
  const linhas = d.linhas.get(empresaId), receitas = d.receitas.get(empresaId);
  if (!linhas && !receitas) return null;
  return calcularAno(montarMeses(linhas ?? []), Number(aliquotaIss ?? 0.03), d.tipos, montarExtras(receitas ?? []));
}

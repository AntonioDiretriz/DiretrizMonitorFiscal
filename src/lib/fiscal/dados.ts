/** Leitura dos dados de apuração no Supabase (compartilhada pelas telas do Fiscal). */
import { db } from "@/lib/dp/db";
import {
  CAMPOS_ENTRADA, calcularAno, mesVazio, type ConfigLP, type MesEntrada, type ReceitasTipo, type RegraSalva, type TipoReceita,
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

/** Regras de receita gravadas (gerais e das empresas). */
export async function carregarRegras(): Promise<RegraSalva[]> {
  const l = await paginar<RegraSalva>((de) => db.from("fiscal_regras_receita")
    .select("id, empresa_id, receita, inicio, presuncao_irpj, presuncao_csll, aliquota_pis, aliquota_cofins, aliquota_iss").order("id").range(de, de + 999));
  return l.map((r) => ({
    ...r, presuncao_irpj: Number(r.presuncao_irpj), presuncao_csll: Number(r.presuncao_csll), aliquota_pis: Number(r.aliquota_pis),
    aliquota_cofins: Number(r.aliquota_cofins), aliquota_iss: r.aliquota_iss === null ? null : Number(r.aliquota_iss),
  }));
}

export type LinhaConfigLP = { empresa_id: string; majora_irpj: boolean; majora_csll: boolean };
export const montarConfig = (ano: number, empresaId: string, regras: RegraSalva[], linha?: LinhaConfigLP | null): ConfigLP => ({
  ano, regras: regras.filter((r) => !r.empresa_id || r.empresa_id === empresaId),
  majoraIrpj: linha?.majora_irpj ?? true, majoraCsll: linha?.majora_csll ?? false,
});

export type Fechamento = { empresa_id: string; mes: number; encerrado_em: string; encerrado_por_nome: string | null; valores: Record<string, number> | null };
/** Meses encerrados no ano (mes de 1 a 12). */
export const carregarFechamentos = (regime: "lp" | "lr", ano: number, empresaId?: string) => paginar<Fechamento>((de) => {
  let q = db.from("fiscal_fechamentos").select("empresa_id, mes, encerrado_em, encerrado_por_nome, valores").eq("regime", regime).eq("ano", ano);
  if (empresaId) q = q.eq("empresa_id", empresaId);
  return q.order("id").range(de, de + 999);
});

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
  const [linhas, receitas, tipos, regras, configs] = await Promise.all([
    paginar<LinhaLP>((de) => db.from("fiscal_apuracao_lp").select("*").eq("ano", ano).order("id").range(de, de + 999)),
    paginar<LinhaReceitaTipo>((de) => db.from("fiscal_receitas_tipo").select("empresa_id, ano, mes, tipo_id, valor").eq("ano", ano).order("id").range(de, de + 999)),
    carregarTipos(),
    carregarRegras(),
    paginar<LinhaConfigLP>((de) => db.from("fiscal_config_lp").select("empresa_id, majora_irpj, majora_csll").order("empresa_id").range(de, de + 999)),
  ]);
  const agrupar = <T extends { empresa_id: string }>(l: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of l) { const a = m.get(x.empresa_id); if (a) a.push(x); else m.set(x.empresa_id, [x]); }
    return m;
  };
  return { linhas: agrupar(linhas), receitas: agrupar(receitas), tipos, regras, configs: new Map(configs.map((c) => [c.empresa_id, c])), ano };
}

export function calcularEmpresaLP(d: Awaited<ReturnType<typeof carregarApuracoesLP>>, empresaId: string, aliquotaIss: number | null) {
  const linhas = d.linhas.get(empresaId), receitas = d.receitas.get(empresaId);
  if (!linhas && !receitas) return null;
  return calcularAno(montarMeses(linhas ?? []), Number(aliquotaIss ?? 0.03), d.tipos, montarExtras(receitas ?? []), montarConfig(d.ano, empresaId, d.regras, d.configs.get(empresaId)));
}

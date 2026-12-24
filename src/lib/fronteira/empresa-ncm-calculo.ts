// Regras puras da aba "NCMs e cálculos" da empresa (tabela empresa_ncm_calculo):
// vínculo atual de cada NCM, histórico, resumo de parâmetros, totais por NCM e
// plano da cópia de vínculos entre empresas. Sem I/O.

import { fluxoValido, parseFluxo } from "./fluxo-calculo";
import type { LogicaDoItem, StatusVinculoNcm, VinculoNcmCalculo } from "./resolver-calculo-item";
import { acharOverrideNcm } from "./resolver-fluxo-ncm";
import { resumoMvaPorOrigem } from "./mva-origem";

export const STATUS_VINCULO: Record<StatusVinculoNcm, string> = {
  A_CLASSIFICAR: "A classificar",
  CLASSIFICADO: "Classificado",
  SEM_COBRANCA: "Sem cobrança",
};

/** Linha completa de empresa_ncm_calculo, como lida pela tela. */
export interface VinculoLinha extends VinculoNcmCalculo {
  origem: string;
  created_at: string;
}

/** Fórmula efetiva de uma lógica com os parâmetros do vínculo: fluxograma válido vence. */
export function formulaDoVinculo(
  logica: LogicaDoItem,
  parametros: Record<string, unknown> | null,
): string {
  if (fluxoValido(parseFluxo(parametros?.fluxo))) return "FLUXO_VISUAL";
  if (fluxoValido(parseFluxo(logica.fluxo))) return "FLUXO_VISUAL";
  return logica.formula_codigo;
}

const vigenteEm = (v: VinculoNcmCalculo, data: string) =>
  v.vigencia_inicio <= data && (v.vigencia_fim == null || v.vigencia_fim >= data);

export interface NcmDaEmpresa {
  ncm: string;
  /** Vínculo vigente hoje; sem ele, o mais recente. */
  atual: VinculoLinha;
  /** Todas as vigências do NCM, da mais recente para a mais antiga. */
  historico: VinculoLinha[];
}

/** Agrupa as linhas por NCM e escolhe a linha que representa o NCM na tabela. */
export function agruparPorNcm(linhas: VinculoLinha[], hoje: string): NcmDaEmpresa[] {
  const porNcm = new Map<string, VinculoLinha[]>();
  for (const l of linhas) porNcm.set(l.ncm, [...(porNcm.get(l.ncm) ?? []), l]);
  return Array.from(porNcm, ([ncm, todas]) => {
    const historico = todas
      .slice()
      .sort((a, b) => b.vigencia_inicio.localeCompare(a.vigencia_inicio));
    return { ncm, atual: historico.find((v) => vigenteEm(v, hoje)) ?? historico[0], historico };
  }).sort((a, b) => a.ncm.localeCompare(b.ncm));
}

const num = (v: unknown) => Number(v);
const br = (v: number) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Texto curto dos parâmetros do vínculo para a tabela. */
export function resumoParametros(v: VinculoNcmCalculo): string {
  if (v.status === "SEM_COBRANCA") return v.fundamento ?? "";
  if (v.status !== "CLASSIFICADO") return "";
  const p = v.parametros ?? {};
  const partes: string[] = [];
  if (num(p.legislacao_valor) > 0) partes.push(`${br(num(p.legislacao_valor))} R$/kg`);
  if (p.mva_por_origem) partes.push(`MVA 4/7/12%: ${resumoMvaPorOrigem(p)}`);
  else if (num(p.mva) > 0) partes.push(`MVA ${br(num(p.mva))}%`);
  if (num(p.aliquota_interna) > 0)
    partes.push(`alíquota interna ${br(num(p.aliquota_interna))}%`);
  if (fluxoValido(parseFluxo(p.fluxo))) partes.push("fluxograma próprio");
  return partes.join(" · ");
}

export interface ItemDaEmpresa {
  ncm: string | null;
  nota_fiscal_id: string;
  valor_total_item: number | null;
  descricao?: string | null;
}
export interface TotaisNcm {
  notas: number;
  valorProdutos: number;
}

/**
 * Notas e valor de produtos por NCM da tabela. Cada item conta para o NCM ou prefixo
 * mais específico cadastrado (8 → 6 → 4 dígitos), como no cálculo.
 */
export function totaisPorNcm(itens: ItemDaEmpresa[], ncms: string[]): Map<string, TotaisNcm> {
  const cadastrados = new Set(ncms);
  const acc = new Map<string, { notas: Set<string>; valor: number }>();
  for (const it of itens) {
    const ncm = (it.ncm ?? "").replace(/\D/g, "");
    const alvo = [8, 6, 4]
      .map((n) => ncm.slice(0, n))
      .find((p) => p.length >= 4 && cadastrados.has(p));
    if (!alvo) continue;
    const a = acc.get(alvo) ?? { notas: new Set<string>(), valor: 0 };
    a.notas.add(it.nota_fiscal_id);
    a.valor += Number(it.valor_total_item ?? 0);
    acc.set(alvo, a);
  }
  return new Map(
    Array.from(acc, ([ncm, a]) => [ncm, { notas: a.notas.size, valorProdutos: a.valor }]),
  );
}

export interface SugestaoNcm {
  logicaId: string;
  logicaNome: string;
  empresas: number;
  parametros: Record<string, unknown>;
}

/**
 * Lógica mais usada para o NCM em outras empresas (vínculos CLASSIFICADO sem fim de vigência).
 * Só sugere; aplicar é sempre uma ação do usuário.
 */
export function sugestoesPorNcm(
  deOutrasEmpresas: VinculoNcmCalculo[],
  logicas: LogicaDoItem[],
): Map<string, SugestaoNcm> {
  type Conta = { empresas: Set<string>; parametros: Record<string, unknown> };
  const contagem = new Map<string, Map<string, Conta>>();
  for (const v of deOutrasEmpresas) {
    if (v.status !== "CLASSIFICADO" || v.vigencia_fim != null || !v.logica_calculo_id) continue;
    const porLogica = contagem.get(v.ncm) ?? new Map<string, Conta>();
    const c = porLogica.get(v.logica_calculo_id) ?? {
      empresas: new Set<string>(),
      parametros: v.parametros ?? {},
    };
    c.empresas.add(v.empresa_id);
    porLogica.set(v.logica_calculo_id, c);
    contagem.set(v.ncm, porLogica);
  }
  const resultado = new Map<string, SugestaoNcm>();
  for (const [ncm, porLogica] of contagem) {
    const [logicaId, c] = Array.from(porLogica).sort(
      (a, b) => b[1].empresas.size - a[1].empresas.size,
    )[0];
    const logica = logicas.find((l) => l.id === logicaId);
    if (!logica || logica.ativa === false) continue;
    resultado.set(ncm, {
      logicaId,
      logicaNome: logica.nome,
      empresas: c.empresas.size,
      parametros: c.parametros,
    });
  }
  return resultado;
}

export type AcaoCopia = "CRIAR" | "CLASSIFICAR_PENDENTE" | "IGNORAR";
export interface ItemCopia {
  origem: VinculoLinha;
  acao: AcaoCopia;
  /** Linha A_CLASSIFICAR do destino que será classificada (acao = CLASSIFICAR_PENDENTE). */
  destinoId?: string;
  motivo?: string;
}

/**
 * Plano da cópia: vínculos vigentes (classificados ou sem cobrança) da empresa de origem.
 * Nunca sobrescreve: NCM já com vínculo no destino é ignorado; NCM só "A classificar" no
 * destino é classificado com o vínculo da origem; NCM sem linha no destino é criado.
 */
export function planejarCopia(
  origem: VinculoLinha[],
  destino: VinculoLinha[],
  hoje: string,
): ItemCopia[] {
  const doDestino = new Map<string, VinculoLinha[]>();
  for (const d of destino) doDestino.set(d.ncm, [...(doDestino.get(d.ncm) ?? []), d]);
  return origem
    .filter((o) => o.status !== "A_CLASSIFICAR" && vigenteEm(o, hoje))
    .sort((a, b) => a.ncm.localeCompare(b.ncm))
    .map((o): ItemCopia => {
      const linhas = doDestino.get(o.ncm) ?? [];
      if (linhas.length === 0) return { origem: o, acao: "CRIAR" };
      const pendente =
        linhas.length === 1 && linhas[0].status === "A_CLASSIFICAR" ? linhas[0] : null;
      if (pendente) return { origem: o, acao: "CLASSIFICAR_PENDENTE", destinoId: pendente.id };
      return { origem: o, acao: "IGNORAR", motivo: "NCM já tem vínculo nesta empresa" };
    });
}

export interface LinhaLegislacaoNcm {
  logica_id: string;
  ncm: string;
  vigencia_inicio?: string | null;
  vigencia_fim?: string | null;
}

export interface SugestaoImportacao {
  logicaId: string;
  logicaNome: string;
  parametros: Record<string, unknown>;
  origem: "LEGISLACAO" | "OUTRAS_EMPRESAS";
}

/**
 * Sugestão de lógica para um NCM recém-importado:
 *  1) NCM cadastrado na legislação de uma lógica ativa (8, depois 6, depois 4 dígitos);
 *  2) lógica mais usada para o NCM em outras empresas;
 *  3) sem sugestão (null).
 */
export function sugerirLogicaImportacao(
  ncm: string,
  legislacao: LinhaLegislacaoNcm[],
  deOutrasEmpresas: Map<string, SugestaoNcm>,
  logicas: LogicaDoItem[],
  hoje: string,
): SugestaoImportacao | null {
  const ativas = new Map(logicas.filter((l) => l.ativa !== false).map((l) => [l.id, l]));
  const linha = acharOverrideNcm(
    ncm,
    legislacao.filter((l) => ativas.has(l.logica_id)),
    hoje,
  );
  if (linha) {
    return {
      logicaId: linha.logica_id,
      logicaNome: ativas.get(linha.logica_id)!.nome,
      parametros: {},
      origem: "LEGISLACAO",
    };
  }
  const outra = deOutrasEmpresas.get(ncm);
  if (outra && ativas.has(outra.logicaId)) {
    return {
      logicaId: outra.logicaId,
      logicaNome: outra.logicaNome,
      parametros: outra.parametros,
      origem: "OUTRAS_EMPRESAS",
    };
  }
  return null;
}

// Análise por NCM de uma auditoria salva. Módulo puro: sem I/O.
//
// A SEFAZ cobra por nota, não por item. Nas notas com mais de um NCM, os valores da nota são
// rateados pelo ICMS calculado de cada item; sem esse cálculo, pelo valor dos itens.
//
// Na Plataforma não há cadastro de NCM por empresa: o tratamento de cada NCM vem do regime
// cadastrado em Fronteira → NCMs e regimes (ff_ncms_regimes).

import type { MemoriaCalculo, NotaXML } from "./fronteiraFiscal";
import type { NotaRelatorio } from "./relatorio-conferencia-pdf";

export type TratamentoNcm = "CALCULADO" | "SEM_COBRANCA" | "A_CLASSIFICAR" | "INDEFINIDO";

export interface ItemAnalisado {
  ncm: string;
  descricao: string;
  valor: number;
  tratamento: TratamentoNcm;
  logicaNome: string | null;
  /** ICMS calculado do item; null quando não há cálculo por item. */
  icms: number | null;
}

/** Itens gravados com a nota no histórico (ff_conferencia_notas.itens_xml). */
export interface ItensGuardados {
  /** false = o sistema não conseguiu calcular a nota (ICMS calculado ficou zero). */
  calculada: boolean;
  itens: Array<{ ncm: string; descricao: string; valor: number; icms: number | null; cfop?: string | null }>;
  /** ICMS-ST já retido pelo fornecedor na NF-e (vST) e desconto da nota (vDesc): base das sugestões de contestação. */
  vST?: number;
  vDesc?: number;
}

export interface LinhaNcm {
  ncm: string;
  descricao: string;
  tratamento: TratamentoNcm;
  logicaNome: string | null;
  notas: number;
  valorItens: number;
  icmsSefaz: number;
  icmsCalculado: number;
  diferenca: number;
  /** Diferença só das notas calculadas (sem as que estão zeradas por falta de cálculo). */
  diferencaConferida: number;
}

export interface InsightsNcm {
  /** Da maior para a menor diferença absoluta. */
  linhas: LinhaNcm[];
  notasAnalisadas: number;
  notasSemItens: number;
  notasRateadas: number;
  /** Notas cobradas pela SEFAZ em que todos os itens estão classificados como sem cobrança. */
  cobradasSemCobranca: { notas: number; valor: number };
  /** Notas salvas com ICMS calculado zero porque o sistema não conseguiu calculá-las. */
  semCalculo: { notas: number; valor: number };
}

export const chaveNota = (n: { nNF: string; cnpjEmitente: string }) => `${n.nNF}|${n.cnpjEmitente}`;

export function analisarNcms(
  notas: NotaRelatorio[],
  itensPorNota: Map<string, ItemAnalisado[]>,
): InsightsNcm {
  const grupos = new Map<string, LinhaNcm & { maiorItem: number }>();
  const vistas = new Set<string>();
  const cobradasSemCobranca = { notas: 0, valor: 0 };
  const semCalculo = { notas: 0, valor: 0 };
  let notasAnalisadas = 0;
  let notasRateadas = 0;

  for (const nota of notas) {
    const chave = chaveNota(nota);
    const itens = itensPorNota.get(chave);
    if (!itens?.length) continue;
    notasAnalisadas++;
    // A mesma nota pode ter mais de uma linha no extrato: os itens só contam uma vez.
    const primeira = !vistas.has(chave);
    vistas.add(chave);

    const ncms = new Set(itens.map((i) => i.ncm));
    if (ncms.size > 1) notasRateadas++;
    if (nota.icmsSefaz >= 1 && itens.every((i) => i.tratamento === "SEM_COBRANCA")) {
      cobradasSemCobranca.notas++;
      cobradasSemCobranca.valor += nota.icmsSefaz;
    }

    const naoCalculada = nota.icmsXmlEditado == null && (nota.calculada === undefined
      ? nota.icmsCalculado === 0 && itens.some((i) => i.icms == null)
      : !nota.calculada);
    if (naoCalculada) {
      semCalculo.notas++;
      semCalculo.valor += nota.icmsSefaz;
    }

    const totalIcms = itens.reduce((s, i) => s + (i.icms ?? 0), 0);
    const totalValor = itens.reduce((s, i) => s + i.valor, 0);
    const porIcms = totalIcms > 0 && !nota.usoConsumo && itens.every((i) => i.icms != null);
    const peso = (i: ItemAnalisado) =>
      porIcms ? (i.icms ?? 0) / totalIcms : totalValor > 0 ? i.valor / totalValor : 1 / itens.length;

    const contados = new Set<string>();
    for (const item of itens) {
      let g = grupos.get(item.ncm);
      if (!g) {
        g = {
          ncm: item.ncm, descricao: item.descricao, tratamento: item.tratamento, logicaNome: item.logicaNome,
          notas: 0, valorItens: 0, icmsSefaz: 0, icmsCalculado: 0, diferenca: 0, diferencaConferida: 0,
          maiorItem: item.valor,
        };
        grupos.set(item.ncm, g);
      }
      if (item.valor > g.maiorItem) {
        g.maiorItem = item.valor;
        g.descricao = item.descricao;
      }
      if (primeira) {
        g.valorItens += item.valor;
        if (!contados.has(item.ncm)) g.notas++;
        contados.add(item.ncm);
      }
      const p = peso(item);
      g.icmsSefaz += nota.icmsSefaz * p;
      g.icmsCalculado += nota.icmsCalculado * p;
      g.diferenca += nota.diferenca * p;
      if (!naoCalculada) g.diferencaConferida += nota.diferenca * p;
    }
  }

  const linhas = Array.from(grupos.values(), ({ maiorItem: _, ...l }) => l).sort(
    (a, b) => Math.abs(b.diferenca) - Math.abs(a.diferenca) || b.icmsSefaz - a.icmsSefaz || a.ncm.localeCompare(b.ncm),
  );
  return { linhas, notasAnalisadas, notasSemItens: notas.length - notasAnalisadas, notasRateadas, cobradasSemCobranca, semCalculo };
}

const so8 = (ncm: string | null | undefined) => (ncm ?? "").replace(/\D/g, "");
const centavos = (v: number) => Math.round(v * 100) / 100;

/**
 * Itens da nota para gravar no histórico. O ICMS por item só existe quando a lógica calcula
 * item a item (peso × legislação): ele é a parte da nota proporcional à base de cada item.
 */
export function itensParaGuardar(xml: NotaXML | undefined, memoria: MemoriaCalculo | undefined, icmsCalculado: number, suportado: boolean): ItensGuardados | null {
  const itens = xml?.itens ?? [];
  if (!itens.length) return null;
  const porItem = memoria?.pesoLegis?.itens;
  const bcTotal = porItem?.reduce((s, i) => s + i.bcItem, 0) ?? 0;
  const temIcms = suportado && !!porItem && porItem.length === itens.length && bcTotal > 0;
  return {
    calculada: suportado,
    itens: itens.map((it, i) => ({
      ncm: so8(it.ncm) || "Sem NCM",
      descricao: (it.xProd ?? "").slice(0, 120),
      valor: centavos(it.vProdItem ?? 0),
      icms: temIcms ? centavos((icmsCalculado * porItem![i].bcItem) / bcTotal) : null,
      cfop: it.entradaFiscal?.cfop ? String(it.entradaFiscal.cfop).replace(/\D/g, "") || null : null,
    })),
    vST: centavos(xml?.vST ?? 0),
    vDesc: centavos(xml?.vDesc ?? 0),
  };
}

/** Linha de ff_ncms_regimes usada para dizer o tratamento de cada NCM. */
export interface RegimeNcm {
  ncm: string;
  regime: string;
  vigencia_inicio: string;
  vigencia_fim: string | null;
}

const NOME_REGIME: Record<string, string> = {
  ST: "Substituição tributária",
  ANTECIPACAO: "Antecipação",
  DIFAL: "DIFAL",
  NORMAL: "Regime normal",
};

/** Regime vigente na data, do código mais específico (8 dígitos) para o mais genérico. */
export function tratamentoDoNcm(ncm: string, data: string, regimes: RegimeNcm[]): Pick<ItemAnalisado, "tratamento" | "logicaNome"> {
  const r = regimes
    .filter((x) => {
      const cod = so8(x.ncm);
      return cod.length >= 2 && ncm.startsWith(cod) && x.vigencia_inicio <= data && (!x.vigencia_fim || x.vigencia_fim >= data);
    })
    .sort((a, b) => so8(b.ncm).length - so8(a.ncm).length || b.vigencia_inicio.localeCompare(a.vigencia_inicio))[0];
  if (!r) return { tratamento: "INDEFINIDO", logicaNome: null };
  if (r.regime === "ISENTO") return { tratamento: "SEM_COBRANCA", logicaNome: null };
  return { tratamento: "CALCULADO", logicaNome: NOME_REGIME[r.regime] ?? r.regime };
}

/** Último dia do período fiscal "MM/AAAA" (AAAA-MM-DD). */
export function fimDoPeriodo(periodo: string): string {
  const m = periodo.match(/^(\d{2})\/(\d{4})$/);
  if (!m) return new Date().toISOString().slice(0, 10);
  const ultimo = new Date(Date.UTC(Number(m[2]), Number(m[1]), 0)).getUTCDate();
  return `${m[2]}-${m[1]}-${String(ultimo).padStart(2, "0")}`;
}

/**
 * Análise por NCM a partir dos itens guardados com as notas. Só leitura.
 * Retorna null quando nenhuma nota da auditoria tem os itens guardados.
 */
export function insightsDasNotas(
  notas: Array<NotaRelatorio & { itens?: ItensGuardados | null }>,
  regimes: RegimeNcm[],
  periodoFiscal: string,
): InsightsNcm | null {
  const data = fimDoPeriodo(periodoFiscal);
  const itensPorNota = new Map<string, ItemAnalisado[]>();
  for (const n of notas) {
    if (!n.itens?.itens?.length || itensPorNota.has(chaveNota(n))) continue;
    itensPorNota.set(chaveNota(n), n.itens.itens.map((it) => ({ ...it, ...tratamentoDoNcm(it.ncm, data, regimes) })));
  }
  if (itensPorNota.size === 0) return null;
  return analisarNcms(notas.map((n) => ({ ...n, calculada: n.itens ? n.itens.calculada : undefined })), itensPorNota);
}

/**
 * ICMS-ST pago pelo destinatário, por item: MVA vigente do NCM, alíquota interna (alíquota + FECP)
 * e delegação a calcularStDestinatario (motor-st-pe). Sem I/O; usado pelo motor do servidor
 * (calcularItem) e pelo cálculo da nota por item (lógica ST_DESTINATARIO), no servidor e na tela.
 */

import { calcularStDestinatario } from "./motor-st-pe";
import type {
  ContextoCalculo,
  ItemNF,
  MvaRow,
  PassoTrace,
  ResultadoItem,
} from "../motor-calculo";

const num = (v: number | null | undefined) => Number(v ?? 0) || 0;

function buscarVigente<T extends { vigencia_inicio: string; vigencia_fim: string | null }>(
  lista: T[],
  data: string,
): T[] {
  return lista.filter(
    (r) => data >= r.vigencia_inicio && (r.vigencia_fim === null || data <= r.vigencia_fim),
  );
}

function escolherMva(mva: MvaRow, aliqInterestadual: number): number {
  if (aliqInterestadual === 4 && mva.mva_ajustada_4 != null) return Number(mva.mva_ajustada_4);
  if (aliqInterestadual === 7 && mva.mva_ajustada_7 != null) return Number(mva.mva_ajustada_7);
  if (aliqInterestadual === 12 && mva.mva_ajustada_12 != null) return Number(mva.mva_ajustada_12);
  return Number(mva.mva_original);
}

export function buscarAliquotaInterna(
  ncm: string | null,
  ctx: Pick<ContextoCalculo, "aliquotas_internas" | "data_referencia" | "perfil">,
): { aliq: number; fecp: number; origem: string } {
  const ncmLimpo = (ncm ?? "").replace(/\D/g, "");
  const candidatos = buscarVigente(ctx.aliquotas_internas, ctx.data_referencia).filter((a) => {
    if (!a.ncm) return true; // genérica
    const an = a.ncm.replace(/\D/g, "");
    return an === ncmLimpo || ncmLimpo.startsWith(an);
  });
  if (candidatos.length > 0) {
    candidatos.sort((a, b) => (b.ncm?.length ?? 0) - (a.ncm?.length ?? 0));
    const c = candidatos[0];
    return {
      aliq: Number(c.aliquota),
      fecp: Number(c.fecp ?? 0),
      origem: c.ncm ? `aliquota_internas[${c.ncm}]` : "aliquota_interna_generica",
    };
  }
  // fallback perfil
  const def = ctx.perfil?.aliquota_interna_default ?? 20.5;
  return { aliq: Number(def), fecp: 0, origem: "perfil_default" };
}

function buscarMva(
  ncm: string | null,
  ctx: Pick<ContextoCalculo, "mvas" | "data_referencia">,
): MvaRow | null {
  const ncmLimpo = (ncm ?? "").replace(/\D/g, "");
  if (!ncmLimpo) return null;
  const candidatos = buscarVigente(ctx.mvas, ctx.data_referencia).filter((m) => {
    const mn = m.ncm.replace(/\D/g, "");
    return mn === ncmLimpo || ncmLimpo.startsWith(mn);
  });
  if (candidatos.length === 0) return null;
  candidatos.sort((a, b) => b.ncm.length - a.ncm.length);
  return candidatos[0];
}

export interface ResultadoStItem {
  /** null quando o cálculo não chegou à base (ST retida ou MVA ausente). */
  baseCalculo: number | null;
  icmsCalculado: number;
  regraFiscalId: string | null;
  recolhimento: ResultadoItem["recolhimento"];
  formulaTxt: string;
  mvaAplicada: number | null;
  pendente: string | null;
}

/** Alíquota interna total (alíquota + FECP) usada no ICMS-ST, com o padrão do perfil como último recurso. */
export function aliquotaInternaSt(
  ncm: string | null,
  ctx: Pick<ContextoCalculo, "aliquotas_internas" | "data_referencia" | "perfil">,
): number {
  const { aliq, fecp } = buscarAliquotaInterna(ncm, ctx);
  return aliq + fecp;
}

/**
 * ICMS-ST de um item: ST já retida para PE não gera cobrança; sem MVA o item fica pendente;
 * senão delega a calcularStDestinatario. `mvaRow` permite informar a MVA do vínculo do NCM.
 */
export function calcularStItem(
  item: ItemNF,
  ctx: Pick<ContextoCalculo, "mvas" | "data_referencia">,
  aliqInterest: number,
  aliqInternaTotal: number,
  trace: PassoTrace[],
  avisos: string[],
  mvaRow: MvaRow | null = buscarMva(item.ncm, ctx),
): ResultadoStItem {
  const icmsDestacado = num(item.valor_icms_item);
  const stItem = num(item.valor_icms_st_item);
  const aliqStItem = num(item.aliquota_icms_st);
  if (stItem > 0 && Math.abs(aliqStItem - aliqInternaTotal) < 0.01) {
    trace.push({
      passo: "ST retida pelo remetente",
      detalhe: `ICMS-ST ${stItem.toFixed(2)} retido com alíquota ${aliqStItem}% (PE)`,
      valor: stItem,
    });
    return {
      baseCalculo: null,
      icmsCalculado: 0,
      regraFiscalId: "INAP_ST",
      recolhimento: null,
      formulaTxt: "ST retida pelo remetente",
      mvaAplicada: null,
      pendente: null,
    };
  }
  if (stItem > 0) {
    avisos.push(
      `ICMS-ST destacado com alíquota de outra UF (${aliqStItem}%) — não aproveitado em PE`,
    );
  }
  if (!mvaRow) {
    const pendente = `MVA não cadastrada para o NCM ${item.ncm}`;
    trace.push({ passo: "mva", detalhe: pendente });
    return {
      baseCalculo: null,
      icmsCalculado: 0,
      regraFiscalId: null,
      recolhimento: null,
      formulaTxt: "ST: pendente",
      mvaAplicada: null,
      pendente,
    };
  }
  const mvaAplicada = escolherMva(mvaRow, aliqInterest);
  const r = calcularStDestinatario({
    dataDocumento: ctx.data_referencia,
    ncm: item.ncm ?? "",
    mva: mvaAplicada,
    aliquotaInterna: aliqInternaTotal,
    aliquotaInterestadual: aliqInterest,
    valores: {
      produtos: num(item.valor_total_item),
      frete: num(item.valor_frete_item),
      ipi: num(item.valor_ipi_item),
      seguro: num(item.valor_seguro_item),
      outras: num(item.valor_outros_item),
      descontoIncondicional: num(item.valor_desconto_item),
      icmsDestacado,
    },
    remetenteSimples: !!item.remetente_simples,
    baseLegalMva: mvaRow.base_legal ?? null,
  });
  for (const p of r.passos) {
    trace.push({
      passo: p.passo,
      detalhe: p.detalhe ?? p.fundamento?.dispositivo ?? "",
      valor: p.valor,
      fundamento: p.fundamento,
    });
  }
  avisos.push(...r.avisos);
  return {
    baseCalculo: r.baseCalculo,
    icmsCalculado: r.valor,
    regraFiscalId: r.regraId,
    recolhimento: { ...r.recolhimento, fundamento: r.passos[0].fundamento! },
    formulaTxt: `ST (pago pelo destinatário): ${r.regraId}`,
    mvaAplicada,
    pendente: null,
  };
}

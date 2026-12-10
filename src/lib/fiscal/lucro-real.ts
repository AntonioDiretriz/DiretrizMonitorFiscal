/**
 * Lucro Real anual com pagamento mensal por estimativa e balancete de
 * suspensão/redução. Segue a planilha "IRPJ CSLL" do escritório: tudo é
 * acumulado de janeiro até o mês, e o imposto do mês é o devido acumulado
 * menos o maior valor já devido nos meses anteriores.
 */
import { ultimoDiaUtil } from "./lucro-presumido";

export const CAMPOS_LR = [
  { key: "lucro", label: "Lucro líquido do mês antes do IR e da CSLL", grupo: "Resultado" },
  { key: "adicoes", label: "Adições (despesas não dedutíveis)" },
  { key: "exclusoes", label: "Exclusões" },
  { key: "incentivos", label: "Incentivos fiscais (dedução do IRPJ)", grupo: "Deduções do IRPJ" },
  { key: "refeicoes_pat", label: "PAT: quantidade de refeições no mês" },
  { key: "irrf", label: "IRRF utilizado no mês", grupo: "Retenções" },
  { key: "irrf_publico", label: "IRRF de órgão público utilizado no mês" },
  { key: "csll_retida", label: "CSLL retida por outras PJ utilizada no mês" },
  { key: "csll_retida_publico", label: "CSLL retida por órgão público utilizada no mês" },
  { key: "irpj_pago", label: "IRPJ pago com DARF", grupo: "Pagamentos" },
  { key: "irpj_perdcomp", label: "IRPJ compensado com PER/DCOMP" },
  { key: "csll_pago", label: "CSLL paga com DARF" },
  { key: "csll_perdcomp", label: "CSLL compensada com PER/DCOMP" },
] as const satisfies readonly { key: string; label: string; grupo?: string }[];

export type CampoLR = (typeof CAMPOS_LR)[number]["key"];
/** `lucro` nulo = mês ainda não apurado. */
export type MesLR = Record<Exclude<CampoLR, "lucro">, number> & { lucro: number | null };
export type SaldosLR = { prejuizo: number; baseNegativa: number };

export const mesVazioLR = (): MesLR => ({
  lucro: null, adicoes: 0, exclusoes: 0, incentivos: 0, refeicoes_pat: 0, irrf: 0, irrf_publico: 0,
  csll_retida: 0, csll_retida_publico: 0, irpj_pago: 0, irpj_perdcomp: 0, csll_pago: 0, csll_perdcomp: 0,
});

const PAT_POR_REFEICAO = 1.99;
const ADICIONAL_MES = 20_000;

export interface ResultadoLR {
  lucroMes: number;
  lucroAcumulado: number;
  adicoes: number;
  exclusoes: number;
  lucroAjustado: number;
  compensacaoIr: number;
  baseIr: number;
  irpj15: number;
  adicional10: number;
  deducoesIr: number;
  irDevido: number;
  irAnterior: number;
  irRetido: number;
  irPagar: number;
  irQuitado: number;
  irProvisao: number;
  compensacaoCsll: number;
  baseCsll: number;
  csllDevida: number;
  csllAnterior: number;
  csllRetida: number;
  csllPagar: number;
  csllQuitada: number;
  csllProvisao: number;
}

/** Compensação de prejuízo: até 30% do lucro ajustado, limitada ao saldo. */
const compensar = (lucro: number, saldo: number) => (lucro <= 0 ? 0 : Math.min(lucro * 0.3, saldo));

/** Calcula de janeiro até o último mês com lucro informado. */
export function calcularLucroReal(meses: MesLR[], saldos: SaldosLR): ResultadoLR[] {
  const ultimo = meses.reduce((u, m, i) => (m.lucro !== null ? i : u), -1);
  const out: ResultadoLR[] = [];
  let lucroAcumulado = 0, adicoes = 0, exclusoes = 0, incentivos = 0, pat = 0;
  let irAnterior = 0, csllAnterior = 0;
  for (let i = 0; i <= ultimo; i++) {
    const m = meses[i];
    const lucroMes = m.lucro ?? 0;
    lucroAcumulado += lucroMes;
    adicoes += m.adicoes;
    exclusoes += m.exclusoes;
    incentivos += m.incentivos;
    pat += m.refeicoes_pat * PAT_POR_REFEICAO * 0.15;
    const lucroAjustado = lucroAcumulado + adicoes - exclusoes;

    const compensacaoIr = compensar(lucroAjustado, saldos.prejuizo);
    const baseIr = lucroAjustado - compensacaoIr;
    const irpj15 = Math.max(0, baseIr * 0.15);
    const adicional10 = Math.max(0, (baseIr - ADICIONAL_MES * (i + 1)) * 0.1);
    // PAT limitado a 4% do IRPJ de 15%
    const deducoesIr = Math.min(irpj15 + adicional10, Math.min(pat, irpj15 * 0.04) + incentivos);
    const irDevido = irpj15 + adicional10 - deducoesIr;
    const irRetido = m.irrf + m.irrf_publico;

    const compensacaoCsll = compensar(lucroAjustado, saldos.baseNegativa);
    const baseCsll = lucroAjustado - compensacaoCsll;
    const csllDevida = Math.max(0, baseCsll * 0.09);
    const csllRetida = m.csll_retida + m.csll_retida_publico;

    const ant = out[i - 1];
    out.push({
      lucroMes, lucroAcumulado, adicoes, exclusoes, lucroAjustado,
      compensacaoIr, baseIr, irpj15, adicional10, deducoesIr, irDevido, irAnterior, irRetido,
      irPagar: irDevido - irAnterior - irRetido,
      irQuitado: m.irpj_pago + m.irpj_perdcomp,
      irProvisao: irDevido - (ant?.irDevido ?? 0),
      compensacaoCsll, baseCsll, csllDevida, csllAnterior, csllRetida,
      csllPagar: csllDevida - csllAnterior - csllRetida,
      csllQuitada: m.csll_pago + m.csll_perdcomp,
      csllProvisao: csllDevida - (ant?.csllDevida ?? 0),
    });
    irAnterior = Math.max(irAnterior, irDevido);
    csllAnterior = Math.max(csllAnterior, csllDevida);
  }
  return out;
}

export type GuiaLR = {
  mes: number; tributo: "IRPJ" | "CSLL"; codigo: string; vencimento: string;
  valor: number; quitado: number; aberto: number;
};

/** Guias da estimativa mensal (último dia útil do mês seguinte). Mês suspenso tem valor zero. */
export function guiasLR(r: ResultadoLR[], ano: number): GuiaLR[] {
  return r.flatMap((x, mes) => {
    const vencimento = mes === 11 ? ultimoDiaUtil(ano + 1, 0) : ultimoDiaUtil(ano, mes + 1);
    const guia = (tributo: GuiaLR["tributo"], codigo: string, pagar: number, quitado: number): GuiaLR => {
      const valor = Math.max(0, pagar);
      return { mes, tributo, codigo, vencimento, valor, quitado, aberto: Math.max(0, valor - quitado) };
    };
    return [guia("IRPJ", "5993", x.irPagar, x.irQuitado), guia("CSLL", "2484", x.csllPagar, x.csllQuitada)];
  });
}

/** Posição do ano: devido sobre o acumulado × estimativas e retenções. Negativo = saldo a recuperar. */
export function posicaoLR(r: ResultadoLR[]) {
  const ult = r[r.length - 1];
  const soma = (f: (x: ResultadoLR) => number) => r.reduce((s, x) => s + f(x), 0);
  const irpj = { devido: ult?.irDevido ?? 0, estimativas: soma((x) => Math.max(0, x.irPagar)), retido: soma((x) => x.irRetido) };
  const csll = { devido: ult?.csllDevida ?? 0, estimativas: soma((x) => Math.max(0, x.csllPagar)), retido: soma((x) => x.csllRetida) };
  return {
    irpj: { ...irpj, saldo: irpj.devido - irpj.estimativas - irpj.retido },
    csll: { ...csll, saldo: csll.devido - csll.estimativas - csll.retido },
  };
}

/** Lê o modelo "IRPJ CSLL AAAA.xlsx" (abas IRPJ e CSLL, colunas D..O = Jan..Dez). */
export async function importarPlanilhaLR(dados: ArrayBuffer): Promise<{ empresa: string; ano: number | null; meses: MesLR[]; saldos: SaldosLR }> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(new Uint8Array(dados), { type: "array" });
  const ir = wb.Sheets["IRPJ"], cs = wb.Sheets["CSLL"];
  if (!ir || !cs) throw new Error("A planilha precisa ter as abas IRPJ e CSLL do modelo do escritório.");
  if (!/LUCRO L[IÍ]QUIDO DO M[EÊ]S/i.test(String(ir["B5"]?.v ?? "")) || !/VALOR UTILIZADO/i.test(String(ir["B109"]?.v ?? ""))) {
    throw new Error("O layout da aba IRPJ é diferente do modelo do escritório.");
  }
  const v = (ws: typeof ir, lin: number, col: number) => {
    const n = Number(ws[XLSX.utils.encode_cell({ r: lin - 1, c: col })]?.v ?? 0);
    return Number.isFinite(n) ? n : 0;
  };
  const meses = Array.from({ length: 12 }, (_, i): MesLR => {
    const c = i + 3;
    return {
      lucro: v(ir, 72, c), adicoes: v(ir, 83, c), exclusoes: v(ir, 93, c), incentivos: v(ir, 46, c), refeicoes_pat: v(ir, 50, c),
      irrf: v(ir, 109, c), irrf_publico: v(ir, 120, c), csll_retida: v(cs, 67, c), csll_retida_publico: v(cs, 56, c),
      irpj_pago: v(ir, 125, c), irpj_perdcomp: v(ir, 126, c) + v(ir, 127, c) + v(ir, 31, c),
      csll_pago: v(cs, 72, c), csll_perdcomp: v(cs, 73, c) + v(cs, 74, c) + v(cs, 29, c),
    };
  });
  // Meses zerados no fim do ano ainda não foram apurados
  for (let i = 11; i >= 0 && meses[i].lucro === 0; i--) meses[i].lucro = null;
  const ano = Number(ir["C3"]?.v);
  return {
    empresa: String(ir["B1"]?.v ?? "").trim(), ano: ano >= 2000 && ano <= 2100 ? ano : null, meses,
    saldos: { prejuizo: Math.abs(v(ir, 15, 1)), baseNegativa: Math.abs(v(cs, 15, 1)) },
  };
}

/** Demonstrativo mês a mês (mesmas linhas na tela e no PDF). */
export const LINHAS_LR: { k: keyof ResultadoLR; label: string; forte?: boolean; grupo?: string }[] = [
  { k: "lucroMes", label: "Lucro líquido do mês antes do IR e da CSLL", grupo: "Lucro real" },
  { k: "lucroAcumulado", label: "Lucro líquido acumulado até o mês" },
  { k: "adicoes", label: "Adições acumuladas" },
  { k: "exclusoes", label: "Exclusões acumuladas" },
  { k: "lucroAjustado", label: "Lucro real antes das compensações", forte: true },
  { k: "compensacaoIr", label: "Compensação de prejuízo fiscal (até 30%)", grupo: "IRPJ" },
  { k: "baseIr", label: "Base de cálculo do IRPJ", forte: true },
  { k: "irpj15", label: "IRPJ 15%" },
  { k: "adicional10", label: "Adicional 10%" },
  { k: "deducoesIr", label: "Deduções (PAT e incentivos)" },
  { k: "irDevido", label: "IRPJ devido no acumulado", forte: true },
  { k: "irAnterior", label: "Devido em meses anteriores" },
  { k: "irRetido", label: "IRRF utilizado" },
  { k: "irPagar", label: "IRPJ do mês - DARF 5993", forte: true },
  { k: "irProvisao", label: "Provisão do IRPJ para contabilização" },
  { k: "compensacaoCsll", label: "Compensação de base negativa (até 30%)", grupo: "CSLL" },
  { k: "baseCsll", label: "Base de cálculo da CSLL", forte: true },
  { k: "csllDevida", label: "CSLL 9% devida no acumulado", forte: true },
  { k: "csllAnterior", label: "Devida em meses anteriores" },
  { k: "csllRetida", label: "CSLL retida utilizada" },
  { k: "csllPagar", label: "CSLL do mês - DARF 2484", forte: true },
  { k: "csllProvisao", label: "Provisão da CSLL para contabilização" },
];

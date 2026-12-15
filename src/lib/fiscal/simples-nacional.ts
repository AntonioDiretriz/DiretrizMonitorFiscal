/**
 * Simples Nacional (LC 123/2006, tabelas da LC 155/2016) e comparação com o
 * Lucro Presumido a partir dos lançamentos da apuração.
 */
import {
  calcularAno, itensDoMes, type ConfigLP, type ItemReceita, type MesEntrada, type ReceitasTipo, type TipoReceita,
} from "./lucro-presumido";

export type Anexo = "I" | "II" | "III" | "IV" | "V";
type Partilha = { irpj: number; csll: number; cofins: number; pis: number; cpp: number; icms?: number; iss?: number; ipi?: number };
type Faixa = { ate: number; aliquota: number; deduzir: number; partilha: Partilha };

export const LIMITE_SIMPLES = 4_800_000;
export const SUBLIMITE = 3_600_000;
const ATE = [180_000, 360_000, 720_000, 1_800_000, 3_600_000, 4_800_000];
const p = (irpj: number, csll: number, cofins: number, pis: number, cpp: number, outros: Pick<Partilha, "icms" | "iss" | "ipi"> = {}): Partilha => ({ irpj, csll, cofins, pis, cpp, ...outros });
const anexo = (aliq: number[], ded: number[], part: Partilha[]): Faixa[] => ATE.map((ate, i) => ({ ate, aliquota: aliq[i] / 100, deduzir: ded[i], partilha: part[i] }));

const I12 = p(5.5, 3.5, 12.74, 2.76, 41.5, { icms: 34 }), I345 = p(5.5, 3.5, 12.74, 2.76, 42, { icms: 33.5 }), II15 = p(5.5, 3.5, 11.51, 2.49, 37.5, { ipi: 7.5, icms: 32 });
const III34 = p(4, 3.5, 13.64, 2.96, 43.4, { iss: 32.5 });
export const ANEXOS: Record<Anexo, Faixa[]> = {
  I: anexo([4, 7.3, 9.5, 10.7, 14.3, 19], [0, 5940, 13860, 22500, 87300, 378000], [I12, I12, I345, I345, I345, p(13.5, 10, 28.27, 6.13, 42.1)]),
  II: anexo([4.5, 7.8, 10, 11.2, 14.7, 30], [0, 5940, 13860, 22500, 85500, 720000], [II15, II15, II15, II15, II15, p(8.5, 7.5, 20.96, 4.54, 23.5, { ipi: 35 })]),
  III: anexo([6, 11.2, 13.5, 16, 21, 33], [0, 9360, 17640, 35640, 125640, 648000],
    [p(4, 3.5, 12.82, 2.78, 43.4, { iss: 33.5 }), p(4, 3.5, 14.05, 3.05, 43.4, { iss: 32 }), III34, III34, p(4, 3.5, 12.82, 2.78, 43.4, { iss: 33.5 }), p(35, 15, 16.03, 3.47, 30.5)]),
  IV: anexo([4.5, 9, 10.2, 14, 22, 33], [0, 8100, 12420, 39780, 183780, 828000],
    [p(18.8, 15.2, 17.67, 3.83, 0, { iss: 44.5 }), p(19.8, 15.2, 20.55, 4.45, 0, { iss: 40 }), p(20.8, 15.2, 19.73, 4.27, 0, { iss: 40 }), p(17.8, 19.2, 18.9, 4.1, 0, { iss: 40 }), p(18.8, 19.2, 18.08, 3.92, 0, { iss: 40 }), p(53.5, 21.5, 20.55, 4.45, 0)]),
  V: anexo([15.5, 18, 19.5, 20.5, 23, 30.5], [0, 4500, 9900, 17100, 62100, 540000],
    [p(25, 15, 14.1, 3.05, 28.85, { iss: 14 }), p(23, 15, 14.1, 3.05, 27.85, { iss: 17 }), p(24, 15, 14.92, 3.23, 23.85, { iss: 19 }), p(21, 15, 15.74, 3.41, 23.85, { iss: 21 }), p(23, 12.5, 14.1, 3.05, 23.85, { iss: 23.5 }), p(35, 15.5, 16.44, 3.56, 29.5)]),
};

/** Alíquota efetiva e partilha para a receita dos 12 meses anteriores. */
export function aliquotaEfetiva(a: Anexo, rbt12: number) {
  const faixas = ANEXOS[a];
  const f = faixas.find((x) => rbt12 <= x.ate) ?? faixas[5];
  return { aliquota: rbt12 > 0 ? (rbt12 * f.aliquota - f.deduzir) / rbt12 : f.aliquota, partilha: f.partilha };
}

/** "fatorR" = Anexo III se a folha for ao menos 28% da receita; senão, Anexo V. */
export type AnexoEscolhido = Anexo | "fatorR";
export type Premissas = {
  /** Anexo por receita (campo fixo ou id do tipo) */
  anexos: Record<string, AnexoEscolhido>;
  /** Folha dos empregados por mês, com FGTS (sem o pró-labore) */
  folhaMensal: number;
  /** Pró-labore de todos os sócios, por mês */
  proLabore: number;
  /** Sócios que recebem pró-labore */
  socios: number;
  /** Receita anual das outras empresas dos sócios que entram no limite do Simples */
  receitaOutrasEmpresas: number;
  /** Sócio pessoa jurídica ou que mora no exterior: impede o Simples */
  socioImpeditivo: boolean;
  /** Encargos patronais no Presumido, em % da folha (CPP 20% + RAT + terceiros) */
  encargosPct: number;
  /** ICMS pago hoje, em % da receita de mercadorias (a apuração do Presumido não inclui) */
  icmsPct: number;
  /** Receita dos 12 meses anteriores ao ano, se não houver lançamentos no sistema. Nulo = empresa nova */
  rbt12Anterior: number | null;
  /** Receita de mercadoria com ICMS por substituição tributária: o ICMS sai do DAS e do Presumido */
  st?: Record<string, boolean>;
  /** Receita de mercadoria com PIS/COFINS monofásico: PIS e COFINS saem do DAS */
  monofasico?: Record<string, boolean>;
};
export const anexoPadrao = (receita: string): AnexoEscolhido => (receita === "rec_mercadorias" || receita === "rec_monofasico" ? "I" : "fatorR");
export const PREMISSAS_PADRAO: Premissas = { anexos: {}, folhaMensal: 0, proLabore: 0, socios: 1, receitaOutrasEmpresas: 0, socioImpeditivo: false, encargosPct: 27.8, icmsPct: 0, rbt12Anterior: null, st: {}, monofasico: {} };

const MERCADORIAS = ["rec_mercadorias", "rec_monofasico"];
export const anexoDe = (pr: Premissas, receita: string): AnexoEscolhido => pr.anexos[receita] ?? anexoPadrao(receita);
/** Venda de mercadoria: os campos de mercadorias ou qualquer receita no Anexo I (comércio) ou II (indústria). */
export const ehMercadoria = (pr: Premissas, receita: string) => MERCADORIAS.includes(receita) || ["I", "II"].includes(anexoDe(pr, receita));
export const temST = (pr: Premissas, receita: string) => ehMercadoria(pr, receita) && !!pr.st?.[receita];
/**
 * Monofásico em receita de mercadoria. Sem escolha salva, vale a regra da apuração:
 * receita sem PIS/COFINS (como "Receita de Mercadorias Monofásico") já nasce marcada.
 */
export const temMonofasico = (pr: Premissas, receita: string, semPisCofins = receita === "rec_monofasico") =>
  ehMercadoria(pr, receita) && (pr.monofasico?.[receita] ?? semPisCofins);

// Pró-labore em 2026: Portaria MPS/MF 13/2026 (teto do INSS) e Lei 15.270/2025 (IR na fonte)
const TETO_INSS = 8475.55;
const FAIXAS_IR = [[2428.8, 0, 0], [2826.65, 0.075, 182.16], [3751.05, 0.15, 394.16], [4664.68, 0.225, 675.49], [Infinity, 0.275, 908.73]] as const;
const INSS_PATRONAL_SOCIO = 0.2;
/** INSS (11% até o teto) e IR na fonte de um sócio, por mês, sem dependentes. */
export function descontosProLabore(valor: number) {
  const inss = Math.min(valor, TETO_INSS) * 0.11;
  const base = Math.max(0, valor - Math.max(inss, 607.2)); // desconto simplificado, se for melhor
  const [, aliq, ded] = FAIXAS_IR.find(([ate]) => base <= ate)!;
  const tabela = Math.max(0, base * aliq - ded);
  if (valor <= 5000) return { inss, ir: 0 }; // isento desde 2026
  const reducao = valor <= 7350 ? 978.62 - 0.133145 * valor : 0;
  return { inss, ir: Math.max(0, tabela - Math.max(0, reducao)) };
}

export type DadosAno = { meses: MesEntrada[]; extras: ReceitasTipo[] };
type Dividido = { interno: number; externo: number };

/** Receita tributável no Simples: aplicação financeira e receitas integrais ficam de fora das duas contas. */
const tributaveis = (itens: ItemReceita[]) => itens.filter((i) => !(i.regra.irpj >= 1 && i.regra.csll >= 1));
const dividir = (itens: ItemReceita[]): Dividido => itens.reduce((s, i) => (i.receita === "rec_exterior" ? { ...s, externo: s.externo + i.valor } : { ...s, interno: s.interno + i.valor }), { interno: 0, externo: 0 });

export type MesSimulado = { mes: number; receita: number; rbt12: number; aliquota: number; fatorR: number | null; das: number; foraDoDas: number };
export type Simulacao = {
  meses: MesSimulado[];
  trimestres: { simples: number; presumido: number; receita: number }[];
  receita: number;
  simples: { das: number; issIcmsFora: number; cpp: number; total: number };
  presumido: { impostos: number; icms: number; encargos: number; total: number };
  /** INSS e IR descontados do pró-labore: igual nos dois regimes, já somado aos totais */
  socio: { inss: number; ir: number; total: number };
  /** Folha + pró-labore por mês que levaria todos os meses ao Anexo III. Nulo = já está ou não se aplica */
  folhaParaAnexoIII: number | null;
  /** Motivo que impede a opção pelo Simples, se houver */
  impedimento: string | null;
  origemRbt12: "lancamentos" | "informada" | "inicio";
  mesesComReceita: number;
  /** Venda de mercadoria no mercado interno sem ICMS-ST (base do ICMS próprio) */
  receitaComIcms: number;
  /** Receita cuja regra na apuração não tem PIS/COFINS (padrão da chave "monofásico") */
  semPisCofins: Record<string, boolean>;
};

type Entrada = {
  ano: number; atual: DadosAno; anterior: DadosAno | null; iss: number; tipos: TipoReceita[]; cfg: ConfigLP; premissas: Premissas;
};
export function simular(a: Entrada): Simulacao {
  const pr = a.premissas;
  const folhaTotal = pr.folhaMensal + pr.proLabore;
  const itensAno = (d: DadosAno, ano: number) => Array.from({ length: 12 }, (_, m) => (d.meses[m] ? tributaveis(itensDoMes(d.meses[m], m, a.iss, a.tipos, d.extras[m], { ...a.cfg, ano })) : []));
  const itens = itensAno(a.atual, a.ano);
  const doAno = itens.map(dividir);
  const anterior = a.anterior ? itensAno(a.anterior, a.ano - 1).map(dividir) : [];
  const temAnterior = anterior.some((x) => x.interno || x.externo);
  const origemRbt12 = temAnterior ? "lancamentos" : pr.rbt12Anterior ? "informada" : "inicio";
  // Receita informada: dividida por igual nos 12 meses, na proporção de mercado interno e externo do ano
  const totInt = doAno.reduce((s, x) => s + x.interno, 0), totExt = doAno.reduce((s, x) => s + x.externo, 0);
  const propExt = totInt + totExt ? totExt / (totInt + totExt) : 0;
  const media = (pr.rbt12Anterior ?? 0) / 12;
  const historico: Dividido[] = origemRbt12 === "lancamentos" ? anterior : Array.from({ length: 12 }, () => ({ interno: media * (1 - propExt), externo: media * propExt }));

  const primeiro = doAno.findIndex((x) => x.interno || x.externo);
  const rbt = (m: number, k: keyof Dividido) => {
    if (origemRbt12 !== "inicio") return [...historico, ...doAno].slice(m, m + 12).reduce((s, x) => s + x[k], 0);
    // Início de atividade: média dos meses anteriores × 12 (no 1º mês, a própria receita × 12)
    const ant = doAno.slice(primeiro, m);
    return ant.length ? (ant.reduce((s, x) => s + x[k], 0) / ant.length) * 12 : doAno[m][k] * 12;
  };

  const comReceita = doAno.filter((x) => x.interno || x.externo).length;
  let cppIV = 0;
  const semPisCofins: Record<string, boolean> = {};
  const meses = itens.flatMap((lista, mes): MesSimulado[] => {
    const receita = doAno[mes].interno + doAno[mes].externo;
    if (!receita) return [];
    const rbtInt = rbt(mes, "interno") || doAno[mes].interno * 12, rbtExt = rbt(mes, "externo") || doAno[mes].externo * 12;
    const total = rbtInt + rbtExt;
    const usaR = lista.some((i) => (pr.anexos[i.receita] ?? anexoPadrao(i.receita)) === "fatorR");
    const fatorR = total ? (folhaTotal * 12) / total : 0;
    let das = 0, foraDoDas = 0, receitaIV = 0;
    for (const i of lista) {
      const esc = anexoDe(pr, i.receita);
      const anx: Anexo = esc === "fatorR" ? (fatorR >= 0.28 ? "III" : "V") : esc;
      const exporta = i.receita === "rec_exterior", mercadoria = ehMercadoria(pr, i.receita);
      const st = temST(pr, i.receita);
      const base = exporta ? rbtExt : rbtInt;
      const { aliquota, partilha } = aliquotaEfetiva(anx, base);
      // Parcelas que saem do DAS (LC 123, art. 18, §4º-A): exportação, monofásico, ICMS-ST e receitas sem ISS
      let fora = 0;
      if (exporta) fora = partilha.pis + partilha.cofins + (partilha.iss ?? 0) + (partilha.icms ?? 0) + (partilha.ipi ?? 0);
      else {
        const semPis = !i.regra.pis && !i.regra.cofins;
        semPisCofins[i.receita] ??= semPis;
        if (mercadoria ? temMonofasico(pr, i.receita, semPis) : semPis) fora += partilha.pis + partilha.cofins;
        if (st) fora += partilha.icms ?? 0;
        if (!mercadoria && !i.regra.iss) fora += partilha.iss ?? 0;
      }
      das += i.valor * aliquota * (1 - fora / 100);
      // Acima do sublimite, ISS e ICMS são pagos por fora (o ICMS-ST já foi recolhido antes)
      if (!exporta && base > SUBLIMITE) foraDoDas += i.valor * (mercadoria ? (st ? 0 : pr.icmsPct / 100) : i.regra.iss);
      if (anx === "IV") receitaIV += i.valor;
    }
    // Anexo IV não inclui a contribuição patronal (sem terceiros, que o Simples dispensa)
    cppIV += (pr.folhaMensal * Math.max(0, pr.encargosPct - 5.8) / 100 + pr.proLabore * INSS_PATRONAL_SOCIO) * (receitaIV / receita);
    return [{ mes, receita, rbt12: total, aliquota: das / receita, fatorR: usaR ? fatorR : null, das, foraDoDas }];
  });

  // Presumido cheio: retenções e deduções são antecipação do imposto, não economia
  const bruto = a.atual.meses.map((m) => ({ ...m, rec_aplicacoes: 0, ret_ir: 0, ret_csll: 0, pis_deduzir: 0, cofins_deduzir: 0, iss_deduzir: 0 }));
  const tiposBase = a.tipos.filter((t) => !(t.presuncao_irpj >= 1 && t.presuncao_csll >= 1));
  const lp = calcularAno(bruto, a.iss, tiposBase, a.atual.extras, a.cfg);
  // ICMS próprio no Presumido: só mercadoria sem ST
  const comIcms = (m: number) => itens[m].reduce((s, i) => s + (ehMercadoria(pr, i.receita) && !temST(pr, i.receita) && i.receita !== "rec_exterior" ? i.valor : 0), 0);
  const icmsMes = (m: number) => comIcms(m) * pr.icmsPct / 100;
  const encargoMes = (m: number) => (doAno[m].interno || doAno[m].externo ? pr.folhaMensal * pr.encargosPct / 100 + pr.proLabore * INSS_PATRONAL_SOCIO : 0);
  const soma = (f: (m: number) => number, de = 0, ate = 12) => { let s = 0; for (let m = de; m < ate; m++) s += f(m); return s; };
  const das = meses.reduce((s, m) => s + m.das, 0), issIcmsFora = meses.reduce((s, m) => s + m.foraDoDas, 0);
  const cppPorMes = comReceita ? cppIV / comReceita : 0;
  const nSocios = Math.max(1, Math.round(pr.socios));
  const desc = descontosProLabore(pr.proLabore / nSocios);
  const socio = { inss: desc.inss * nSocios * comReceita, ir: desc.ir * nSocios * comReceita, total: 0 };
  socio.total = socio.inss + socio.ir;
  const socioMes = comReceita ? socio.total / comReceita : 0;

  const trimestres = [0, 1, 2, 3].map((t) => {
    const ms = meses.filter((m) => Math.floor(m.mes / 3) === t);
    const tri = lp.trimestral[t];
    return {
      receita: ms.reduce((s, m) => s + m.receita, 0),
      simples: ms.reduce((s, m) => s + m.das + m.foraDoDas + cppPorMes + socioMes, 0),
      presumido: tri.irPagar + tri.csllPagar + soma((m) => lp.mensal[m].pis + lp.mensal[m].cofins + lp.mensal[m].iss + icmsMes(m) + encargoMes(m), t * 3, t * 3 + 3) + ms.length * socioMes,
    };
  });
  const presumido = { impostos: lp.totais.impostos, icms: soma(icmsMes), encargos: soma(encargoMes), total: 0 };
  presumido.total = presumido.impostos + presumido.icms + presumido.encargos + socio.total;
  const comR = meses.filter((m) => m.fatorR !== null);
  const folhaParaAnexoIII = comR.some((m) => m.fatorR! < 0.28) ? Math.ceil(Math.max(...comR.map((m) => m.rbt12)) * 0.28 / 12 * 100 - 1e-6) / 100 : null;

  const maiorRbt = (k: keyof Dividido) => Math.max(0, doAno.reduce((s, x) => s + x[k], 0), ...(origemRbt12 === "inicio" ? [] : [historico.reduce((s, x) => s + x[k], 0)]));
  const lim = LIMITE_SIMPLES.toLocaleString("pt-BR");
  const impedimento = pr.socioImpeditivo ? "A empresa tem sócio pessoa jurídica ou que mora no exterior."
    : maiorRbt("interno") > LIMITE_SIMPLES ? `A receita no mercado interno passa de R$ ${lim} no ano, o limite do Simples.`
    : maiorRbt("externo") > LIMITE_SIMPLES ? `A receita de exportação passa de R$ ${lim} no ano, o limite do Simples.`
      : pr.receitaOutrasEmpresas > 0 && maiorRbt("interno") + pr.receitaOutrasEmpresas > LIMITE_SIMPLES ? `Somada às outras empresas dos sócios, a receita passa do limite do Simples.` : null;
  return {
    meses, trimestres, receita: meses.reduce((s, m) => s + m.receita, 0),
    simples: { das, issIcmsFora, cpp: cppIV, total: das + issIcmsFora + cppIV + socio.total }, presumido, socio, folhaParaAnexoIII, impedimento, origemRbt12, mesesComReceita: comReceita,
    receitaComIcms: soma(comIcms), semPisCofins,
  };
}

/**
 * E se o pró-labore subisse até a empresa cair no Anexo III? Compara com a situação atual,
 * já descontando o INSS e o IR a mais que o sócio pagaria.
 */
export function simularProLaboreMaior(a: Entrada, atual: Simulacao): { proLabore: number; simulacao: Simulacao; ganho: number } | null {
  if (atual.folhaParaAnexoIII === null || atual.impedimento) return null;
  const proLabore = atual.folhaParaAnexoIII - a.premissas.folhaMensal;
  if (proLabore <= a.premissas.proLabore) return null;
  const simulacao = simular({ ...a, premissas: { ...a.premissas, proLabore } });
  return { proLabore, simulacao, ganho: atual.simples.total - simulacao.simples.total };
}

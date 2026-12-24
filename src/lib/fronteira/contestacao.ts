import { formatBRL } from "./format";
import { tratamentoDoNcm, type ItensGuardados, type RegimeNcm } from "./insights-ncm";

// ───────────── Contestação do ICMS Fronteira na SEFAZ-PE ─────────────
// Monta o conteúdo do relatório de contestação (o modelo do fiscal da Diretriz):
//   1. quanto pagar e quanto contestar;
//   2. o que compõe o valor a pagar, por tipo de item;
//   3. o que contestar, por motivo da SEFAZ;
//   4. passo a passo no e-Fisco e observações;
//   5. notas a contestar, com ICMS declarado e o texto para o campo Descrição.
// Motivo, justificativa e texto são SUGERIDOS pelas regras abaixo e podem ser
// revistos pela equipe na tela de auditoria antes de salvar.

/** Diferença mínima (R$) para sugerir contestar a nota: abaixo disso, igual à tela ("sem diferença relevante"). */
export const MINIMO_CONTESTAR = 1;

/** Motivos como aparecem na lista do e-Fisco (só o 214 vem com código no informativo da SEFAZ). */
export const MOTIVOS_SEFAZ = ["SIMPLES REMESSA", "214 - OUTROS", "USO, CONSUMO E ATIVO FIXO"] as const;

export const FONTE_REGRAS = "SEFAZ-PE, informativo Contestação da Antecipação Tributária, atualizado em 20/03/2026.";

export interface Contestacao {
  contestar: boolean;
  motivo: string;
  /** Frase curta: "Por que contestar". */
  resumo: string;
  /** Texto para colar no campo Descrição do e-Fisco. */
  texto: string;
}

export interface NotaContestacao {
  nNF: string;
  registro?: string | null;
  nomeEmitente?: string | null;
  icmsSefaz: number;
  icmsCalculado: number;
  icmsXmlEditado?: number | null;
  itens?: ItensGuardados | null;
  /** Escolha salva pela equipe; sem ela, vale a sugestão. */
  contestacao?: Partial<Contestacao> | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** "DD/MM/AAAA" ou "AAAA-MM-DD" → "AAAA-MM-DD" (null se não for data). */
export function dataISO(v?: string | null): string | null {
  const s = (v ?? "").trim();
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

export const declaradoDa = (n: Pick<NotaContestacao, "icmsCalculado" | "icmsXmlEditado">) => r2(n.icmsXmlEditado ?? n.icmsCalculado);

const ehRemessa = (cfop?: string | null) => !!cfop && /^[56]949$/.test(cfop);
const ehImobilizado = (cfop?: string | null) => !!cfop && /^[56]55[1-5]$/.test(cfop);

/** "Item 1 (KIT AIRBAG)", "Itens 1 e 2 (CARREGADOR)", "Itens 1 a 4 (BANNER, FAIXA E PIN)". */
export function descreverItens(itens: { n: number; descricao: string }[]) {
  if (!itens.length) return "Nota";
  const nums = itens.map((i) => i.n);
  const seguidos = nums.every((n, k) => k === 0 || n === nums[k - 1] + 1);
  const rotulo = nums.length === 1 ? `Item ${nums[0]}`
    : nums.length === 2 ? `Itens ${nums[0]} e ${nums[1]}`
      : seguidos ? `Itens ${nums[0]} a ${nums[nums.length - 1]}`
        : `Itens ${nums.slice(0, -1).join(", ")} e ${nums[nums.length - 1]}`;
  const nomes = [...new Set(itens.map((i) => i.descricao.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim().toUpperCase()).filter(Boolean))];
  const lista = nomes.length <= 1 ? nomes.join("") : `${nomes.slice(0, -1).slice(0, 4).join(", ")} E ${nomes[nomes.length - 1]}`;
  return lista ? `${rotulo} (${lista.length > 70 ? `${lista.slice(0, 67)}...` : lista})` : rotulo;
}

/** Sugestão de contestação pelas regras usadas pelo fiscal (CFOP 6949, ST retido, desconto, uso próprio, sem MVA). */
export function sugerirContestacao(n: NotaContestacao, regimes: RegimeNcm[], dataRef: string): Contestacao {
  const declarado = declaradoDa(n);
  const excesso = r2(n.icmsSefaz - declarado);
  const calculada = n.itens?.calculada ?? n.icmsCalculado > 0;
  const contestar = calculada && excesso >= MINIMO_CONTESTAR;
  const itens = (n.itens?.itens ?? []).map((it, i) => ({ ...it, n: i + 1, regime: regimeDo(it.ncm, dataRef, regimes) }));
  const vd = `Valor declarado: ${formatBRL(declarado)}.`;
  const vST = n.itens?.vST ?? 0, vDesc = n.itens?.vDesc ?? 0;

  const remessa = itens.filter((i) => ehRemessa(i.cfop));
  if (remessa.length) {
    return {
      contestar, motivo: "SIMPLES REMESSA",
      resumo: "Remessa (CFOP 6949), não é compra para revenda: não cabe MVA",
      texto: `${descreverItens(remessa)}: operação CFOP 6949, outra saída não especificada, sem venda para comercialização. Não cabe MVA. Devido somente o diferencial de alíquotas. ${vd}`,
    };
  }
  if (vST > 0) {
    return {
      contestar, motivo: "214 - OUTROS",
      resumo: vDesc > 0 ? "O fornecedor já reteve a ST na nota e a SEFAZ não abateu; também ignorou o desconto" : "O fornecedor já reteve a ST na nota e a SEFAZ não abateu",
      texto: `${descreverItens(itens)}: ICMS-ST já retido pelo remetente na NF-e, ${formatBRL(vST)}${vDesc > 0 ? `, e desconto de ${formatBRL(vDesc)}` : ""}, não ${vDesc > 0 ? "considerados" : "abatido"} na cobrança. ${vd}`,
    };
  }
  if (vDesc > 0) {
    return {
      contestar, motivo: "214 - OUTROS",
      resumo: "A SEFAZ calculou sobre o valor sem abater o desconto da nota",
      texto: `${descreverItens(itens)}: a base não considerou o desconto de ${formatBRL(vDesc)} destacado na NF-e. ${vd}`,
    };
  }
  const imob = itens.filter((i) => ehImobilizado(i.cfop));
  const uso = itens.filter((i) => i.regime === "DIFAL");
  if (imob.length || (uso.length && uso.length === itens.length)) {
    return {
      contestar, motivo: "USO, CONSUMO E ATIVO FIXO",
      resumo: imob.length ? "Imobilizado: cabe só o diferencial de alíquotas" : "Uso próprio: cabe só o diferencial de alíquotas",
      texto: `${descreverItens(imob.length ? imob : uso)}: ${imob.length ? "bem do ativo fixo" : "material para uso do estabelecimento"}, sem revenda. Devido somente o diferencial de alíquotas. ${vd}`,
    };
  }
  const semMva = itens.filter((i) => i.regime === "ANTECIPACAO");
  if (semMva.length && itens.some((i) => i.regime === "ST")) {
    const ncms = [...new Set(semMva.map((i) => i.ncm))].join(", ");
    return {
      contestar, motivo: "214 - OUTROS",
      resumo: "Parte dos itens foi cobrada com MVA, mas é antecipação sem MVA",
      texto: `${descreverItens(semMva)}, NCM ${ncms}: sujeito${semMva.length > 1 ? "s" : ""} à antecipação sem MVA. Demais itens com MVA. Valor declarado da nota: ${formatBRL(declarado)}.`,
    };
  }
  return {
    contestar, motivo: "214 - OUTROS",
    resumo: "Cobrança acima do devido pela legislação",
    texto: `${descreverItens(itens)}: ICMS devido pela legislação ${formatBRL(declarado)}, cobrado ${formatBRL(n.icmsSefaz)}. ${vd}`,
  };
}

function regimeDo(ncm: string, dataRef: string, regimes: RegimeNcm[]) {
  const t = tratamentoDoNcm(ncm, dataRef, regimes);
  if (t.tratamento === "SEM_COBRANCA") return "ISENTO";
  if (t.tratamento !== "CALCULADO") return null;
  const r = [...regimes]
    .filter((x) => ncm.startsWith(x.ncm.replace(/\D/g, "")) && x.vigencia_inicio <= dataRef && (!x.vigencia_fim || x.vigencia_fim >= dataRef))
    .sort((a, b) => b.ncm.replace(/\D/g, "").length - a.ncm.replace(/\D/g, "").length)[0];
  return r?.regime ?? null;
}

/** A escolha final da nota: o que a equipe salvou, completando com a sugestão. */
export function contestacaoDa(n: NotaContestacao, regimes: RegimeNcm[], dataRef: string): Contestacao {
  const s = sugerirContestacao(n, regimes, dataRef);
  const c = n.contestacao ?? {};
  return {
    contestar: c.contestar ?? s.contestar,
    motivo: c.motivo?.trim() || s.motivo,
    resumo: c.resumo?.trim() || s.resumo,
    texto: c.texto?.trim() || s.texto,
  };
}

// ───────────── Composição do valor a pagar ─────────────
export const TIPOS = [
  { chave: "ST", rotulo: "ICMS-ST (peças com MVA)" },
  { chave: "REMESSA", rotulo: "Consumo - remessas CFOP 6949" },
  { chave: "USO", rotulo: "Consumo - uso próprio" },
  { chave: "ANTECIPACAO", rotulo: "Antecipado sem MVA" },
  { chave: "IMOBILIZADO", rotulo: "Imobilizado" },
  { chave: "NORMAL", rotulo: "Regime normal" },
  { chave: "ISENTO", rotulo: "Sem cobrança" },
  { chave: "SEM_REGIME", rotulo: "NCM sem regime cadastrado" },
  { chave: "SEM_ITENS", rotulo: "Notas sem os itens do XML" },
] as const;
type Tipo = (typeof TIPOS)[number]["chave"];

function tipoDoItem(it: { ncm: string; cfop?: string | null }, dataRef: string, regimes: RegimeNcm[]): Tipo {
  if (ehRemessa(it.cfop)) return "REMESSA";
  if (ehImobilizado(it.cfop)) return "IMOBILIZADO";
  const r = regimeDo(it.ncm, dataRef, regimes);
  if (r === "ST") return "ST";
  if (r === "ANTECIPACAO") return "ANTECIPACAO";
  if (r === "DIFAL") return "USO";
  if (r === "ISENTO") return "ISENTO";
  if (r === "NORMAL") return "NORMAL";
  return "SEM_REGIME";
}

export interface RelatorioContestacao {
  totalCobrado: number;
  totalContestar: number;
  totalPagar: number;
  composicao: { rotulo: string; valor: number; parte: number }[];
  /** Notas cujo valor foi dividido entre tipos diferentes de item. */
  notasRateadas: number;
  porMotivo: { motivo: string; valor: number; notas: number }[];
  notas: Array<{
    registro: string; nNF: string; fornecedor: string;
    cobrado: number; declarado: number; contestado: number;
  } & Contestacao>;
  /** Fornecedores cujas notas pedem comprovante de recolhimento (GNRE ou DIFAL). */
  comprovantes: string[];
}

export function montarContestacao(notas: NotaContestacao[], regimes: RegimeNcm[], dataRef: string): RelatorioContestacao {
  const somaTipo = new Map<Tipo, number>();
  let notasRateadas = 0;
  const lista: RelatorioContestacao["notas"] = [];
  const motivos = new Map<string, { valor: number; notas: number }>();
  const comprovantes = new Set<string>();
  let totalCobrado = 0, totalContestar = 0;

  for (const n of notas) {
    totalCobrado += n.icmsSefaz;
    const c = contestacaoDa(n, regimes, dataRef);
    const declarado = declaradoDa(n);
    const contestado = c.contestar ? Math.max(0, r2(n.icmsSefaz - declarado)) : 0;
    const pagar = r2(n.icmsSefaz - contestado);
    if (contestado > 0) {
      totalContestar += contestado;
      const fornecedor = (n.nomeEmitente ?? "").trim() || "—";
      lista.push({ registro: n.registro ?? "", nNF: n.nNF, fornecedor, cobrado: r2(n.icmsSefaz), declarado, contestado, ...c });
      const m = motivos.get(c.motivo) ?? { valor: 0, notas: 0 };
      m.valor += contestado; m.notas++;
      motivos.set(c.motivo, m);
      if (/reteve a ST|DIFAL/i.test(`${c.resumo} ${c.texto}`) && !/cabe só o diferencial/i.test(c.resumo)) comprovantes.add(fornecedor);
    }

    // Divide o valor a pagar da nota entre os tipos dos itens (pelo ICMS do item, senão pelo valor)
    const itens = n.itens?.itens ?? [];
    if (!itens.length) { somaTipo.set("SEM_ITENS", (somaTipo.get("SEM_ITENS") ?? 0) + pagar); continue; }
    const porIcms = itens.every((i) => i.icms != null) && itens.some((i) => (i.icms ?? 0) > 0);
    const peso = (i: (typeof itens)[number]) => (porIcms ? (i.icms ?? 0) : i.valor);
    const total = itens.reduce((s, i) => s + peso(i), 0);
    const tipos = new Set<Tipo>();
    itens.forEach((i) => {
      const t = tipoDoItem(i, dataRef, regimes);
      if (total <= 0 || peso(i) > 0) tipos.add(t);
      const parte = total > 0 ? (pagar * peso(i)) / total : pagar / itens.length;
      somaTipo.set(t, (somaTipo.get(t) ?? 0) + parte);
    });
    if (tipos.size > 1 && pagar > 0) notasRateadas++;
  }

  const totalPagar = r2(totalCobrado - totalContestar);
  // Arredonda cada tipo e joga a sobra de centavos no maior, para a soma bater com o total a pagar
  const composicao = TIPOS.filter((t) => Math.abs(somaTipo.get(t.chave) ?? 0) >= 0.005)
    .map((t) => ({ rotulo: t.rotulo, valor: r2(somaTipo.get(t.chave)!) }));
  const sobra = r2(totalPagar - composicao.reduce((s, c) => s + c.valor, 0));
  if (composicao.length && sobra) {
    const maior = composicao.reduce((a, b) => (b.valor > a.valor ? b : a));
    maior.valor = r2(maior.valor + sobra);
  }

  const porMotivo = [...motivos.entries()].map(([motivo, m]) => ({ motivo, valor: r2(m.valor), notas: m.notas }))
    .sort((a, b) => b.valor - a.valor);
  const ordem = new Map(porMotivo.map((m, i) => [m.motivo, i]));
  return {
    totalCobrado: r2(totalCobrado),
    totalContestar: r2(totalContestar),
    totalPagar,
    composicao: composicao.map((c) => ({ ...c, parte: totalPagar > 0 ? c.valor / totalPagar : 0 })),
    notasRateadas,
    porMotivo,
    // Notas agrupadas na ordem dos motivos (maior valor primeiro) e, dentro, do maior contestado
    notas: lista.sort((a, b) => ordem.get(a.motivo)! - ordem.get(b.motivo)! || b.contestado - a.contestado),
    comprovantes: [...comprovantes],
  };
}

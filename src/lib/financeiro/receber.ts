import * as XLSX from "xlsx";

// ───────────── Contas a receber: importação do faturamento e baixa automática ─────────────
// 1. O relatório de faturamento do mês (Excel, CSV ou PDF) vira contas a receber.
// 2. O relatório de recebimentos de um período dá baixa automática no que bater.
// 3. O que continua em aberto e já venceu fica sinalizado para cobrança.

export type CampoFaturamento = "cliente" | "documento" | "numero" | "emissao" | "vencimento" | "valor";
export type CampoRecebimento = "cliente" | "documento" | "numero" | "data" | "valor";
export type Mapa<C extends string> = Partial<Record<C, number>>; // campo → índice da coluna

export type ItemFaturamento = {
  cliente: string; documento: string; numero: string;
  emissao: string | null; vencimento: string | null; valor: number;
};
export type ItemRecebimento = { cliente: string; documento: string; numero: string; data: string | null; valor: number };

/** Conta em aberto (o que importa para a baixa). */
export type ContaAberta = {
  id: string; cliente: string; documento: string | null; numero: string | null;
  vencimento: string; valor: number; valor_recebido: number;
};
export type Baixa = { contaId: string; recebimento: number; valor: number; data: string | null; regra: string; quitada: boolean };

const s = (v: unknown) => (v == null ? "" : String(v).trim());

/** Sem acento, maiúsculas, sem pontuação e sem sufixos de empresa. */
export function normalizarNome(n: string) {
  return n.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\b(LTDA|ME|EPP|EIRELI|S ?A|SA|MEI|CIA|E)\b/g, " ")
    .replace(/\s+/g, " ").trim();
}
export const soDigitos = (v: unknown) => s(v).replace(/\D/g, "");
/** Número de nota/documento comparável: só dígitos e sem zeros à esquerda (ou o texto, se não tiver dígito). */
export const normalizarNumero = (v: unknown) => {
  const d = soDigitos(v).replace(/^0+/, "");
  return d || s(v).toUpperCase();
};

/** "1.234,56", "1234.56", "R$ 1.234,56", número do Excel, "(100,00)" → número. */
export function lerValor(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  let t = s(v).replace(/R\$|\s/gi, "");
  if (!t) return null;
  const negativo = /^\(.*\)$/.test(t) || t.startsWith("-") || /D$/i.test(t);
  t = t.replace(/[()\-+]|[CD]$/gi, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.round((negativo ? -n : n) * 100) / 100;
}

const iso = (a: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
/** Data → "AAAA-MM-DD". Aceita dd/mm/aaaa, dd/mm/aa, aaaa-mm-dd, Date e número de série do Excel. */
export function lerData(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const p = XLSX.SSF.parse_date_code(v);
    return p ? iso(p.y, p.m, p.d) : null;
  }
  const t = s(v);
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const a = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    return iso(a, Number(m[2]), Number(m[1]));
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? iso(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

// ───────────── Colunas ─────────────
const CABECALHOS: Record<CampoFaturamento | "data", RegExp> = {
  cliente: /^(cliente|tomador|sacado|raz[aã]o\s*social|nome(\s+do\s+(cliente|tomador))?|destinat[aá]rio|pagador|devedor)/i,
  documento: /^(cnpj|cpf|cnpj\s*\/\s*cpf|cpf\s*\/\s*cnpj|documento\s+do\s+(cliente|tomador)|inscri[cç][aã]o)/i,
  numero: /^(n[uú]mero|n[º°o]\.?|nf|nfs-?e|nota(\s+fiscal)?|fatura|documento|doc\.?|t[ií]tulo|boleto|nosso\s+n[uú]mero)(?![a-z])/i,
  emissao: /^(emiss[aã]o|data(\s+de)?\s+emiss[aã]o|dt\.?\s*emiss|compet[eê]ncia)/i,
  vencimento: /^(vencimento|data(\s+de)?\s+vencimento|dt\.?\s*venc|venc\.?)/i,
  valor: /^(valor|vlr\.?|total|valor\s+(total|l[ií]quido|da\s+nota|do\s+servi[cç]o|recebido|pago))/i,
  data: /^(data(\s+(de|do))?\s*(pagamento|recebimento|cr[eé]dito|baixa|liquida[cç][aã]o)?|pagamento|recebimento|dt\.?\s*(pgto|pagto|receb|cr[eé]d)|cr[eé]dito|baixa|liquida[cç][aã]o)$/i,
};
const PREFERE_VALOR = /(recebid|pag[oa]|l[ií]quid|total)/i;

function detectar<C extends string>(cab: unknown[], campos: C[], chave: (c: C) => keyof typeof CABECALHOS): Mapa<C> {
  const mapa: Mapa<C> = {};
  const usadas = new Set<number>();
  for (const campo of campos) {
    const re = CABECALHOS[chave(campo)];
    const candidatas = cab.map((h, i) => ({ h: s(h), i })).filter(({ h, i }) => h && !usadas.has(i) && re.test(h));
    if (!candidatas.length) continue;
    const escolhida = chave(campo) === "valor" ? (candidatas.find((c) => PREFERE_VALOR.test(c.h)) ?? candidatas[0]) : candidatas[0];
    mapa[campo] = escolhida.i;
    usadas.add(escolhida.i);
  }
  return mapa;
}
// Ordem importa: os mais específicos primeiro, para "Data de vencimento" não virar "data"
export const detectarFaturamento = (cab: unknown[]) =>
  detectar<CampoFaturamento>(cab, ["vencimento", "emissao", "documento", "valor", "numero", "cliente"], (c) => c);
export const detectarRecebimento = (cab: unknown[]) =>
  detectar<CampoRecebimento>(cab, ["data", "documento", "valor", "numero", "cliente"], (c) => c);

/** Linha de cabeçalho: a primeira (até a 30ª) que tenha cliente e valor reconhecidos. */
export function acharCabecalho(rows: unknown[][]) {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const m = detectarFaturamento(rows[i]);
    if (m.valor != null && (m.cliente != null || m.documento != null)) return i;
  }
  return 0;
}

export async function lerTabela(file: File): Promise<unknown[][]> {
  // PDF: lido como tabela pela posição dos textos (receber-pdf.ts)
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return (await import("./receber-pdf")).lerTabelaPdf(file);
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
}

const ehTotal = (t: string) => /^(total|subtotal|soma)\b/i.test(t);

export function montarFaturamento(rows: unknown[][], cab: number, m: Mapa<CampoFaturamento>, vencimentoPadrao: string | null): ItemFaturamento[] {
  const out: ItemFaturamento[] = [];
  for (const r of rows.slice(cab + 1)) {
    const cliente = m.cliente != null ? s(r[m.cliente]) : "";
    const documento = m.documento != null ? soDigitos(r[m.documento]) : "";
    const valor = m.valor != null ? lerValor(r[m.valor]) : null;
    if ((!cliente && !documento) || ehTotal(cliente) || valor == null || valor <= 0) continue;
    out.push({
      cliente: cliente || documento, documento,
      numero: m.numero != null ? s(r[m.numero]) : "",
      emissao: m.emissao != null ? lerData(r[m.emissao]) : null,
      vencimento: (m.vencimento != null ? lerData(r[m.vencimento]) : null) ?? vencimentoPadrao,
      valor,
    });
  }
  return out;
}

export function montarRecebimentos(rows: unknown[][], cab: number, m: Mapa<CampoRecebimento>): ItemRecebimento[] {
  const out: ItemRecebimento[] = [];
  for (const r of rows.slice(cab + 1)) {
    const cliente = m.cliente != null ? s(r[m.cliente]) : "";
    const documento = m.documento != null ? soDigitos(r[m.documento]) : "";
    const numero = m.numero != null ? s(r[m.numero]) : "";
    const valor = m.valor != null ? lerValor(r[m.valor]) : null;
    if ((!cliente && !documento && !numero) || ehTotal(cliente) || valor == null || valor <= 0) continue;
    out.push({ cliente, documento, numero, data: m.data != null ? lerData(r[m.data]) : null, valor });
  }
  return out;
}

/** Já existe essa conta? (mesmo nº + cliente, ou mesmo cliente + valor + vencimento) */
export function chaveConta(c: { cliente: string; documento?: string | null; numero?: string | null; vencimento?: string | null; valor: number }) {
  const quem = soDigitos(c.documento) || normalizarNome(c.cliente);
  return c.numero ? `${quem}|n${normalizarNumero(c.numero)}` : `${quem}|${c.vencimento ?? ""}|${c.valor.toFixed(2)}`;
}

/**
 * O que falta importar. Mesmo nº com vencimento próprio e diferente é parcela da mesma nota;
 * sem vencimento no relatório, vale só o nº (o vencimento padrão pode mudar entre importações).
 */
export function separarNovos(
  itens: ItemFaturamento[],
  contas: { cliente: string; documento?: string | null; numero?: string | null; vencimento: string; valor: number }[],
  vencimentoPadrao: string | null,
) {
  const chaves = new Set(contas.map((c) => chaveConta(c)));
  const comVenc = new Set(contas.map((c) => `${chaveConta(c)}|${c.vencimento}`));
  const novos: ItemFaturamento[] = [];
  let parcelas = 0;
  for (const i of itens) {
    const k = chaveConta(i);
    if (!chaves.has(k)) { novos.push(i); continue; }
    const proprio = !!i.numero && !!i.vencimento && i.vencimento !== vencimentoPadrao;
    if (proprio && !comVenc.has(`${k}|${i.vencimento}`)) { novos.push(i); parcelas++; }
  }
  return { novos, parcelas };
}

/** Identifica um recebimento para não dar a mesma baixa de novo ao reimportar o relatório. */
export const chaveRecebimento = (r: ItemRecebimento) =>
  `${soDigitos(r.documento) || normalizarNome(r.cliente)}|${r.numero ? normalizarNumero(r.numero) : ""}|${r.data ?? ""}|${r.valor.toFixed(2)}`;
export type Aplicado = { k: string; conta: string };

/** Tira do relatório o que já foi baixado antes. Baixa desfeita (conta sem valor recebido) volta a valer. */
export function separarJaBaixados(itens: ItemRecebimento[], anteriores: Aplicado[], contasComBaixa: Set<string>) {
  const restam = new Map<string, number>();
  for (const a of anteriores) if (contasComBaixa.has(a.conta)) restam.set(a.k, (restam.get(a.k) ?? 0) + 1);
  const novos: ItemRecebimento[] = [], repetidos: ItemRecebimento[] = [];
  for (const i of itens) {
    const k = chaveRecebimento(i), n = restam.get(k) ?? 0;
    if (n > 0) { restam.set(k, n - 1); repetidos.push(i); } else novos.push(i);
  }
  return { novos, repetidos };
}

// ───────────── Baixa automática ─────────────
const TOLERANCIA = 0.05;

/**
 * Casa cada recebimento com uma conta em aberto, nesta ordem:
 *  1. mesmo nº do documento/nota (e mesmo cliente, quando o relatório trouxer)
 *  2. mesmo CNPJ/CPF e mesmo valor do saldo
 *  3. mesmo nome do cliente e mesmo valor do saldo
 *  4. mesmo CNPJ/CPF ou nome, quando o cliente só tem uma conta em aberto (baixa parcial ou total)
 * Entre várias candidatas, fica a de vencimento mais antigo.
 */
export function conciliar(contas: ContaAberta[], recebimentos: ItemRecebimento[]) {
  const saldo = new Map(contas.map((c) => [c.id, Math.round((c.valor - c.valor_recebido) * 100) / 100]));
  const abertas = () => contas.filter((c) => (saldo.get(c.id) ?? 0) > TOLERANCIA)
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const baixas: Baixa[] = [];
  const naoIdentificados: { indice: number; item: ItemRecebimento }[] = [];
  /** Pagamento maior que o saldo da conta: a diferença não é baixada e precisa ser conferida. */
  const sobras: { contaId: string; item: ItemRecebimento; valor: number }[] = [];

  recebimentos.forEach((r, indice) => {
    const doc = soDigitos(r.documento), nome = normalizarNome(r.cliente), num = r.numero ? normalizarNumero(r.numero) : "";
    const mesmoCliente = (c: ContaAberta) =>
      (doc && soDigitos(c.documento) === doc) || (nome && normalizarNome(c.cliente) === nome);
    const valorBate = (c: ContaAberta) => Math.abs((saldo.get(c.id) ?? 0) - r.valor) <= TOLERANCIA;
    const lista = abertas();
    let regra = "";
    let conta: ContaAberta | undefined;
    if (num) {
      conta = lista.find((c) => c.numero && normalizarNumero(c.numero) === num && (!(doc || nome) || mesmoCliente(c)));
      regra = "nº do documento";
    }
    if (!conta && doc) { conta = lista.find((c) => soDigitos(c.documento) === doc && valorBate(c)); regra = "CNPJ/CPF e valor"; }
    if (!conta && nome) { conta = lista.find((c) => normalizarNome(c.cliente) === nome && valorBate(c)); regra = "cliente e valor"; }
    if (!conta) {
      const doCliente = lista.filter(mesmoCliente);
      if (doCliente.length === 1) { conta = doCliente[0]; regra = "única conta do cliente"; }
    }
    if (!conta) { naoIdentificados.push({ indice, item: r }); return; }
    const antes = saldo.get(conta.id) ?? 0;
    const valor = Math.min(r.valor, antes);
    const depois = Math.round((antes - valor) * 100) / 100;
    saldo.set(conta.id, depois);
    const sobra = Math.round((r.valor - valor) * 100) / 100;
    if (sobra > TOLERANCIA) sobras.push({ contaId: conta.id, item: r, valor: sobra });
    baixas.push({ contaId: conta.id, recebimento: indice, valor, data: r.data, regra, quitada: depois <= TOLERANCIA });
  });
  return { baixas, naoIdentificados, sobras };
}

/** Situação para a tela: recebida, parcial, vencida (cobrar) ou a vencer. */
export function situacao(c: { status: string; vencimento: string }, hoje: string) {
  if (c.status === "recebido") return "recebido" as const;
  if (c.vencimento < hoje) return "vencido" as const;
  return c.status === "parcial" ? ("parcial" as const) : ("aberto" as const);
}

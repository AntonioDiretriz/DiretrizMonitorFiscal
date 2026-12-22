import * as XLSX from "xlsx";
import type { PlanilhaLida } from "./folha";

/**
 * Importação de planilha "do jeito que vier": o DP diz uma vez o que é cada coluna
 * (código, nome, uma rubrica ou ignorar) e a regra fica salva para a empresa.
 * As colunas são reconhecidas pelo texto do cabeçalho, então a regra continua valendo
 * quando o cliente troca a ordem das colunas ou começa a lista em outra linha.
 */

export type PapelColuna = "ignorar" | "codigo" | "nome" | "rubrica";

export interface ColunaModelo {
  /** Texto do cabeçalho na planilha (como veio). */
  cabecalho: string;
  /** Posição (0 = coluna A) quando a regra foi criada: usada se o cabeçalho não for achado. */
  indice: number;
  papel: PapelColuna;
  rubricaNome?: string;
  rubricaCodigo?: string;
}

export interface ModeloImportacao {
  aba: string;
  /** Linha do cabeçalho (1 = primeira linha da planilha). */
  linhaCabecalho: number;
  colunas: ColunaModelo[];
  pularSemCodigo: boolean;
}

export interface AbaPlanilha {
  nome: string;
  linhas: unknown[][];
}

export interface LinhaImportada {
  /** Linha na planilha (1 = primeira). */
  linha: number;
  codigo: string;
  nome: string;
  valores: (number | null)[];
}

export interface LinhaPulada {
  linha: number;
  texto: string;
  motivo: string;
}

export interface ResultadoModelo {
  rubricas: { nome: string; codigo: string }[];
  funcionarios: LinhaImportada[];
  pulados: LinhaPulada[];
  /** Cabeçalhos da regra que não foram achados na planilha. */
  naoAchadas: string[];
  /** Índice de cada papel já resolvido (para a tela mostrar as colunas certas). */
  indices: { codigo: number; nome: number; rubricas: number[] };
}

const txt = (v: unknown) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());
/** Célula para mostrar ao usuário: número com no máximo 2 casas. */
const mostrar = (v: unknown) => (typeof v === "number" ? v.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) : txt(v));

/** Cabeçalho comparável: sem acento, maiúsculas, sem espaços sobrando. */
export const normalizarCabecalho = (v: unknown) =>
  txt(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

/** Letra da coluna (0 → A, 26 → AA). */
export function letraColuna(i: number) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Teto de colunas lidas: planilhas costumam declarar milhares de colunas vazias formatadas. */
const MAX_COLUNAS = 150;

/** Linhas da aba sem as células vazias do fim (a planilha pode dizer que vai até a coluna UBR). */
export function linhasDaAba(ws: XLSX.WorkSheet): unknown[][] {
  if (!ws["!ref"]) return [];
  // Lê só a área com conteúdo: percorrer o intervalo declarado inteiro pode levar segundos
  const decl = XLSX.utils.decode_range(ws["!ref"]);
  let maxC = -1, maxR = -1;
  for (const k of Object.keys(ws)) {
    if (k[0] === "!") continue;
    const cel = ws[k] as XLSX.CellObject;
    if (cel.v == null || cel.v === "") continue;
    const { c, r } = XLSX.utils.decode_cell(k);
    if (c < MAX_COLUNAS && c > maxC) maxC = c;
    if (r > maxR) maxR = r;
  }
  if (maxC < 0) return [];
  const area = { s: { r: 0, c: 0 }, e: { r: Math.min(maxR, decl.e.r), c: Math.min(maxC, decl.e.c) } };
  const bruto = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, blankrows: true, range: area });
  return bruto.map((r) => {
    const linha = Array.from({ length: Math.min(r.length, MAX_COLUNAS) }, (_, i) => r[i] ?? "");
    let fim = linha.length;
    while (fim > 0 && !txt(linha[fim - 1])) fim--;
    return linha.slice(0, fim);
  });
}

export async function lerAbas(file: File): Promise<AbaPlanilha[]> {
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false });
  return wb.SheetNames.map((nome) => ({ nome, linhas: linhasDaAba(wb.Sheets[nome]) }))
    .filter((a) => a.linhas.some((l) => l.length));
}

/** Valor em reais vindo como número ou texto ("R$ 1.034,00", "R$ 1,034.00", "399"). */
export function lerValor(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  let s = txt(v).replace(/R\$|\s/g, "");
  if (!s || s === "-") return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
  s = s.replace(/[()-]/g, "");
  const ultVirg = s.lastIndexOf(","), ultPonto = s.lastIndexOf(".");
  if (ultVirg >= 0 && ultPonto >= 0) {
    // O separador que vem por último é o decimal
    s = ultVirg > ultPonto ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (ultVirg >= 0) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  }
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = Math.round(Number(s) * 100) / 100;
  return neg ? -n : n;
}

/** Código do funcionário: número sem ".0", texto sem espaços. */
export function lerCodigo(v: unknown) {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v).replace(/\.0+$/, "");
  return txt(v);
}

const PARECE_CODIGO = /^(MATRICULA|MAT\.?|CODIGO|COD\.?|COD\.? FUNC.*|CODIGO DO FUNCIONARIO|CHAPA|REGISTRO)$/;
const PARECE_NOME = /^(NOME|NOME DO FUNCIONARIO|FUNCIONARIO|COLABORADOR|EMPREGADO|NOME COMPLETO)$/;

/** Primeira linha que tem cara de cabeçalho: um campo de nome e outros textos ao lado. */
export function detectarCabecalho(linhas: unknown[][]): number {
  const limite = Math.min(linhas.length, 40);
  for (let i = 0; i < limite; i++) {
    const cels = linhas[i].map(normalizarCabecalho);
    if (cels.some((c) => PARECE_NOME.test(c)) && cels.filter(Boolean).length >= 2) return i + 1;
  }
  for (let i = 0; i < limite; i++) {
    if (linhas[i].filter((c) => txt(c) && typeof c !== "number").length >= 3) return i + 1;
  }
  return 1;
}

export function cabecalhosDa(linhas: unknown[][], linhaCabecalho: number) {
  const r = linhas[linhaCabecalho - 1] ?? [];
  const largura = Math.min(MAX_COLUNAS, Math.max(r.length, ...linhas.slice(linhaCabecalho, linhaCabecalho + 30).map((l) => l.length)));
  return Array.from({ length: largura }, (_, i) => txt(r[i]));
}

/** Primeira proposta: acha código e nome pelo texto; no VR, a coluna TOTAL vira o vale. */
export function sugerirModelo(aba: AbaPlanilha, modulo: "variaveis" | "vr"): ModeloImportacao {
  const linhaCabecalho = detectarCabecalho(aba.linhas);
  const cabs = cabecalhosDa(aba.linhas, linhaCabecalho);
  let temCodigo = false, temNome = false, temValor = false;
  const colunas = cabs.map((cabecalho, indice): ColunaModelo => {
    const n = normalizarCabecalho(cabecalho);
    if (!temCodigo && PARECE_CODIGO.test(n)) { temCodigo = true; return { cabecalho, indice, papel: "codigo" }; }
    if (!temNome && PARECE_NOME.test(n)) { temNome = true; return { cabecalho, indice, papel: "nome" }; }
    if (modulo === "vr" && !temValor && /^(TOTAL|VALOR TOTAL|VALOR VR|VALOR)$/.test(n)) {
      temValor = true;
      return { cabecalho, indice, papel: "rubrica", rubricaNome: "VALE REFEIÇÃO", rubricaCodigo: "0253" };
    }
    return { cabecalho, indice, papel: "ignorar" };
  });
  return { aba: aba.nome, linhaCabecalho, colunas, pularSemCodigo: true };
}

/**
 * Leva uma regra salva para a planilha nova: acha o cabeçalho de novo (pode ter mudado de linha)
 * e reposiciona cada coluna pelo texto. O que não achar fica de fora e é avisado.
 */
export function ajustarModelo(aba: AbaPlanilha, modelo: ModeloImportacao): { modelo: ModeloImportacao; naoAchadas: string[] } {
  const usadas = modelo.colunas.filter((c) => c.papel !== "ignorar");
  const procura = usadas.map((c) => normalizarCabecalho(c.cabecalho)).filter(Boolean);
  let linhaCabecalho = modelo.linhaCabecalho;
  const limite = Math.min(aba.linhas.length, 60);
  let melhor = -1;
  for (let i = 0; i < limite; i++) {
    const cels = new Set(aba.linhas[i].map(normalizarCabecalho));
    const acertos = procura.filter((p) => cels.has(p)).length;
    if (acertos > melhor) { melhor = acertos; linhaCabecalho = i + 1; }
    if (acertos === procura.length) break;
  }
  if (melhor <= 0) linhaCabecalho = modelo.linhaCabecalho;

  const cabs = cabecalhosDa(aba.linhas, linhaCabecalho);
  const normal = cabs.map(normalizarCabecalho);
  const naoAchadas: string[] = [];
  const papelDe = new Map<number, ColunaModelo>();
  for (const c of usadas) {
    const alvo = normalizarCabecalho(c.cabecalho);
    let i = alvo ? normal.findIndex((n, k) => n === alvo && !papelDe.has(k)) : -1;
    if (i < 0 && !alvo && c.indice < cabs.length && !papelDe.has(c.indice)) i = c.indice; // coluna sem título: vale a posição
    if (i < 0) { naoAchadas.push(c.cabecalho || letraColuna(c.indice)); continue; }
    papelDe.set(i, c);
  }
  return {
    naoAchadas,
    modelo: {
      ...modelo,
      aba: aba.nome,
      linhaCabecalho,
      colunas: cabs.map((cabecalho, indice) => {
        const c = papelDe.get(indice);
        return c ? { ...c, cabecalho, indice } : { cabecalho, indice, papel: "ignorar" as const };
      }),
    },
  };
}

const FIM_DE_LISTA = /^(TOTAL|TOTAL GERAL|SUBTOTAL|LEGENDA)\b/;

export function aplicarModelo(aba: AbaPlanilha, modelo: ModeloImportacao): ResultadoModelo {
  const iCodigo = modelo.colunas.find((c) => c.papel === "codigo")?.indice ?? -1;
  const iNome = modelo.colunas.find((c) => c.papel === "nome")?.indice ?? -1;
  const rubs = modelo.colunas.filter((c) => c.papel === "rubrica");
  const rubricas = rubs.map((c, k) => ({
    nome: txt(c.rubricaNome) || txt(c.cabecalho) || `RUBRICA ${k + 1}`,
    codigo: txt(c.rubricaCodigo),
  }));
  const funcionarios: LinhaImportada[] = [];
  const pulados: LinhaPulada[] = [];
  if (iNome < 0) return { rubricas, funcionarios, pulados, naoAchadas: [], indices: { codigo: iCodigo, nome: iNome, rubricas: rubs.map((c) => c.indice) } };

  for (let i = modelo.linhaCabecalho; i < aba.linhas.length; i++) {
    const r = aba.linhas[i];
    const nome = txt(r[iNome]).toUpperCase();
    const codigo = iCodigo >= 0 ? lerCodigo(r[iCodigo]) : "";
    const valores = rubs.map((c) => lerValor(r[c.indice]));
    if (!nome && !codigo) {
      if (r.some((c) => txt(c))) pulados.push({ linha: i + 1, texto: r.map(mostrar).filter(Boolean).join(" · ").slice(0, 80), motivo: "sem nome" });
      continue;
    }
    if (FIM_DE_LISTA.test(normalizarCabecalho(nome))) { pulados.push({ linha: i + 1, texto: nome, motivo: "linha de total" }); continue; }
    if (!nome) { pulados.push({ linha: i + 1, texto: codigo, motivo: "sem nome" }); continue; }
    if (modelo.pularSemCodigo && iCodigo >= 0 && !codigo) { pulados.push({ linha: i + 1, texto: nome, motivo: "sem código" }); continue; }
    funcionarios.push({ linha: i + 1, codigo, nome, valores: valores.map((v) => (v ? v : null)) });
  }
  return { rubricas, funcionarios, pulados, naoAchadas: [], indices: { codigo: iCodigo, nome: iNome, rubricas: rubs.map((c) => c.indice) } };
}

/** O que falta na regra para dar para importar. */
export function problemasDoModelo(modelo: ModeloImportacao): string[] {
  const p: string[] = [];
  const conta = (papel: PapelColuna) => modelo.colunas.filter((c) => c.papel === papel).length;
  if (conta("nome") !== 1) p.push(conta("nome") ? "Marque só uma coluna como Nome." : "Marque a coluna com o nome do funcionário.");
  if (conta("codigo") > 1) p.push("Marque só uma coluna como Código.");
  if (!conta("rubrica")) p.push("Marque pelo menos uma coluna de valor (rubrica).");
  for (const c of modelo.colunas) if (c.papel === "rubrica" && !txt(c.rubricaCodigo))
    p.push(`Informe o código da rubrica no Domínio para a coluna ${c.cabecalho || letraColuna(c.indice)}.`);
  return p;
}

/** Converte para o formato que a criação da competência já grava. */
export function paraPlanilhaLida(r: ResultadoModelo, excluidas: Set<number> = new Set()): PlanilhaLida {
  return {
    codigoEmpresa: "", razaoSocial: "", cnpj: "", competencia: "",
    rubricas: r.rubricas,
    funcionarios: r.funcionarios.filter((f) => !excluidas.has(f.linha))
      .map((f) => ({ tipo_calculo: "11", codigo: f.codigo, nome: f.nome, valores: f.valores })),
  };
}

/** Só o que precisa ser guardado da regra. */
export function modeloParaSalvar(m: ModeloImportacao) {
  return {
    aba: m.aba,
    linha_cabecalho: m.linhaCabecalho,
    pular_sem_codigo: m.pularSemCodigo,
    colunas: m.colunas.filter((c) => c.papel !== "ignorar").map((c) => ({
      cabecalho: c.cabecalho, indice: c.indice, papel: c.papel,
      ...(c.papel === "rubrica" ? { rubricaNome: txt(c.rubricaNome), rubricaCodigo: txt(c.rubricaCodigo) } : {}),
    })),
  };
}

export function modeloSalvo(row: { aba?: string | null; linha_cabecalho?: number | null; pular_sem_codigo?: boolean | null; colunas?: unknown }): ModeloImportacao {
  return {
    aba: row.aba ?? "",
    linhaCabecalho: row.linha_cabecalho ?? 1,
    pularSemCodigo: row.pular_sem_codigo ?? true,
    colunas: Array.isArray(row.colunas) ? (row.colunas as ColunaModelo[]) : [],
  };
}

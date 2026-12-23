import { detectarFaturamento, detectarRecebimento } from "./receber";

// ───────────── Relatórios de faturamento / recebimentos em PDF ─────────────
// O PDF vira a mesma tabela (linhas × colunas) que sai do Excel, e daí em diante a
// importação é igual: colunas reconhecidas pelo cabeçalho, baixa automática etc.
//   1. Os textos de cada página são agrupados em linhas (mesma altura).
//   2. Textos vizinhos na linha viram uma célula; um espaço largo separa colunas.
//   3. A linha de cabeçalho (Cliente, Vencimento, Valor…) define onde fica cada coluna;
//      as linhas de baixo são encaixadas nas colunas pela posição.
// Só funciona com PDF que tem texto (gerado pelo sistema), não com imagem escaneada.

export type ItemPdf = { str: string; x: number; y: number; w: number };
type Celula = { t: string; x0: number; x1: number };

/** Distância (em pontos) a partir da qual dois textos da mesma linha são colunas diferentes. */
const ESPACO_COLUNA = 6;
/** Diferença de altura (em pontos) tolerada para dois textos serem da mesma linha. */
const MESMA_LINHA = 2.5;

const limpo = (s: string) => s.replace(/\s+/g, " ").trim();

/** Agrupa os textos da página em linhas, de cima para baixo. */
export function linhasDaPagina(itens: ItemPdf[]): ItemPdf[][] {
  const linhas: { y: number; itens: ItemPdf[] }[] = [];
  for (const it of itens) {
    if (!it.str || !it.str.trim()) continue;
    const l = linhas.find((x) => Math.abs(x.y - it.y) <= MESMA_LINHA);
    if (l) l.itens.push(it); else linhas.push({ y: it.y, itens: [it] });
  }
  return linhas.sort((a, b) => b.y - a.y).map((l) => l.itens.sort((a, b) => a.x - b.x));
}

/** Junta os textos próximos da linha em células. */
export function celulasDaLinha(linha: ItemPdf[]): Celula[] {
  const out: Celula[] = [];
  for (const it of linha) {
    const x1 = it.x + Math.max(it.w, 0);
    const ult = out[out.length - 1];
    if (ult && it.x - ult.x1 < ESPACO_COLUNA) {
      ult.t = limpo(`${ult.t} ${it.str}`);
      ult.x1 = Math.max(ult.x1, x1);
    } else {
      out.push({ t: limpo(it.str), x0: it.x, x1 });
    }
  }
  return out.filter((c) => c.t);
}

/** É o cabeçalho de um relatório de faturamento ou de recebimentos? */
function ehCabecalho(textos: string[]) {
  const f = detectarFaturamento(textos);
  if (f.valor != null && (f.cliente != null || f.documento != null)) return true;
  const r = detectarRecebimento(textos);
  return r.valor != null && (r.cliente != null || r.documento != null || r.numero != null);
}

/**
 * Tabela (cabeçalho + linhas) a partir dos textos das páginas do PDF.
 * Lança erro com explicação quando não há texto ou não acha o cabeçalho.
 */
export function tabelaDoPdf(paginas: ItemPdf[][]): string[][] {
  const brutas = paginas.flatMap((p) => linhasDaPagina(p));
  const linhas = brutas.map(celulasDaLinha);
  if (!linhas.length) throw new Error("Este PDF não tem texto para ler (parece imagem escaneada). Exporte o relatório do sistema em PDF ou em Excel.");

  const iCab = linhas.findIndex((l) => ehCabecalho(l.map((c) => c.t)));
  if (iCab < 0) throw new Error("Não achei o cabeçalho da tabela no PDF (colunas como Cliente, Vencimento e Valor). Se puder, exporte em Excel.");
  const cab = linhas[iCab];
  const textoCab = cab.map((c) => c.t).join("|");

  // Fronteira entre uma coluna e a seguinte: meio do espaço entre os títulos
  const fronteiras = cab.slice(0, -1).map((c, i) => (c.x1 + cab[i + 1].x0) / 2);
  const colunaDe = (x0: number, x1: number) => {
    const meio = (x0 + x1) / 2;
    const i = fronteiras.findIndex((f) => meio < f);
    return i < 0 ? cab.length - 1 : i;
  };

  const tabela: string[][] = [cab.map((c) => c.t)];
  for (let k = iCab + 1; k < linhas.length; k++) {
    if (linhas[k].map((c) => c.t).join("|") === textoCab) continue; // cabeçalho repetido em outra página
    // Cada texto vai para a coluna pela posição; uma palavra colada na anterior continua
    // na mesma coluna, a não ser que já comece depois do início do título da coluna seguinte.
    const r: string[] = Array(cab.length).fill("");
    let ant: { col: number; x1: number } | null = null;
    for (const it of brutas[k]) {
      const t = limpo(it.str);
      if (!t) continue;
      const x1 = it.x + Math.max(it.w, 0);
      let col = colunaDe(it.x, x1);
      if (ant && it.x - ant.x1 < ESPACO_COLUNA && col > ant.col && it.x < cab[ant.col + 1].x0 - 1) col = ant.col;
      r[col] = limpo(`${r[col]} ${t}`);
      ant = { col, x1 };
    }
    tabela.push(r);
  }
  return tabela;
}

export async function lerTabelaPdf(file: File): Promise<string[][]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default as string;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const paginas: ItemPdf[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const c = await (await doc.getPage(n)).getTextContent();
    paginas.push(c.items.flatMap((i) => ("str" in i ? [{ str: i.str, x: i.transform[4] as number, y: i.transform[5] as number, w: i.width }] : [])));
  }
  return tabelaDoPdf(paginas);
}

export const ehPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

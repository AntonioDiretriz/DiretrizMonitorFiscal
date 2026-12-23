import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { acharCabecalho, detectarFaturamento, detectarRecebimento, montarFaturamento, montarRecebimentos } from "./receber";
import { celulasDaLinha, linhasDaPagina, tabelaDoPdf, type ItemPdf } from "./receber-pdf";

/** Escreve um relatório em PDF: colunas com posição e alinhamento, várias páginas, cabeçalho repetido. */
async function relatorio(titulo: string, colunas: { nome: string; x: number; direita?: number }[], linhas: string[][], porPagina = 1000) {
  const pdf = await PDFDocument.create();
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (let ini = 0; ini < linhas.length || ini === 0; ini += porPagina) {
    const p = pdf.addPage([595, 842]);
    let y = 800;
    p.drawText(titulo, { x: 40, y, size: 13, font: negrito });
    p.drawText("Emitido em 22/12/2026 - Página " + (ini / porPagina + 1), { x: 380, y, size: 8, font: fonte });
    y -= 30;
    const escrever = (textos: string[], f = fonte) => {
      colunas.forEach((c, i) => {
        const t = textos[i] ?? "";
        const x = c.direita != null ? c.direita - f.widthOfTextAtSize(t, 8) : c.x;
        if (t) p.drawText(t, { x, y, size: 8, font: f });
      });
      y -= 14;
    };
    escrever(colunas.map((c) => c.nome), negrito);
    for (const l of linhas.slice(ini, ini + porPagina)) escrever(l);
  }
  return pdf.save();
}

/** Lê os textos do PDF como a tela faz (pdf.js), página por página. */
async function textos(bytes: Uint8Array): Promise<ItemPdf[][]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: false }).promise;
  const paginas: ItemPdf[][] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const c = await (await doc.getPage(n)).getTextContent();
    paginas.push(c.items.flatMap((i) => ("str" in i ? [{ str: i.str, x: i.transform[4] as number, y: i.transform[5] as number, w: i.width }] : [])));
  }
  return paginas;
}

describe("faturamento em PDF", () => {
  it("vira a mesma importação do Excel, com várias páginas, nomes longos e total", async () => {
    const linhas = [
      ["1001", "TESTE PADARIA SAO JOSE LTDA", "11.111.111/0001-11", "01/12/2026", "10/12/2026", "1.200,00"],
      ["1002", "TESTE OFICINA DO ZE", "22.222.222/0001-22", "01/12/2026", "10/12/2026", "850,00"],
      ["1003", "COMERCIO DE ALIMENTOS BOM PRECO E CIA LTDA ME", "33.333.333/0001-33", "01/12/2026", "15/12/2026", "500,00"],
      ["1004", "TESTE FARMACIA SAUDE", "444.444.444-44", "01/12/2026", "15/12/2026", "980,50"],
      ["1005", "TESTE AUTO PECAS NORTE", "55.555.555/0001-55", "01/12/2026", "05/01/2027", "11.500,00"],
      ["TOTAL", "", "", "", "", "15.030,50"],
    ];
    const bytes = await relatorio("RELATÓRIO DE FATURAMENTO - 12/2026", [
      { nome: "Nº NF", x: 40 }, { nome: "Cliente", x: 80 }, { nome: "CNPJ/CPF", x: 290 },
      { nome: "Emissão", x: 380 }, { nome: "Vencimento", x: 440 }, { nome: "Valor", x: 0, direita: 555 },
    ], linhas, 3);
    const rows = tabelaDoPdf(await textos(bytes));
    const cab = acharCabecalho(rows);
    expect(rows[cab]).toEqual(["Nº NF", "Cliente", "CNPJ/CPF", "Emissão", "Vencimento", "Valor"]);
    const itens = montarFaturamento(rows, cab, detectarFaturamento(rows[cab]), null);
    expect(itens).toEqual([
      { cliente: "TESTE PADARIA SAO JOSE LTDA", documento: "11111111000111", numero: "1001", emissao: "2026-12-01", vencimento: "2026-12-10", valor: 1200 },
      { cliente: "TESTE OFICINA DO ZE", documento: "22222222000122", numero: "1002", emissao: "2026-12-01", vencimento: "2026-12-10", valor: 850 },
      { cliente: "COMERCIO DE ALIMENTOS BOM PRECO E CIA LTDA ME", documento: "33333333000133", numero: "1003", emissao: "2026-12-01", vencimento: "2026-12-15", valor: 500 },
      { cliente: "TESTE FARMACIA SAUDE", documento: "44444444444", numero: "1004", emissao: "2026-12-01", vencimento: "2026-12-15", valor: 980.5 },
      { cliente: "TESTE AUTO PECAS NORTE", documento: "55555555000155", numero: "1005", emissao: "2026-12-01", vencimento: "2027-01-05", valor: 11500 },
    ]);
  });
});

describe("recebimentos em PDF", () => {
  it("lê data, pagador, documento, nosso número e valor, com células vazias", async () => {
    const bytes = await relatorio("EXTRATO DE RECEBIMENTOS 01/12/2026 A 17/12/2026", [
      { nome: "Data do crédito", x: 40 }, { nome: "Pagador", x: 120 }, { nome: "CPF/CNPJ", x: 300 },
      { nome: "Nosso número", x: 400 }, { nome: "Valor pago", x: 0, direita: 555 },
    ], [
      ["09/12/2026", "TESTE PADARIA SAO JOSE", "11.111.111/0001-11", "1001", "1.200,00"],
      ["14/12/2026", "Mercado Bom Preço", "33333333000133", "", "500,00"],
      ["16/12/2026", "TESTE FARMACIA SAUDE", "", "", "400,00"],
    ]);
    const rows = tabelaDoPdf(await textos(bytes));
    const cab = acharCabecalho(rows);
    const itens = montarRecebimentos(rows, cab, detectarRecebimento(rows[cab]));
    expect(itens).toEqual([
      { cliente: "TESTE PADARIA SAO JOSE", documento: "11111111000111", numero: "1001", data: "2026-12-09", valor: 1200 },
      { cliente: "Mercado Bom Preço", documento: "33333333000133", numero: "", data: "2026-12-14", valor: 500 },
      { cliente: "TESTE FARMACIA SAUDE", documento: "", numero: "", data: "2026-12-16", valor: 400 },
    ]);
  });
});

describe("montagem da tabela", () => {
  const it_ = (str: string, x: number, y: number, w = str.length * 4) => ({ str, x, y, w });
  it("agrupa por linha e junta palavras próximas numa célula", () => {
    const l = linhasDaPagina([it_("Valor", 300, 700), it_("Cliente", 50, 700.8), it_("PADARIA", 50, 680), it_("SAO", 81, 680.5), it_("1.200,00", 300, 680)]);
    expect(l.map((x) => celulasDaLinha(x).map((c) => c.t))).toEqual([["Cliente", "Valor"], ["PADARIA SAO", "1.200,00"]]);
  });
  it("nome longo quebrado em palavras não invade a coluna vizinha, mesmo colado nela", () => {
    const pag = [
      it_("Cliente", 80, 700), it_("CNPJ", 290, 700), it_("Valor", 520, 700),
      // cada palavra é um texto, como alguns sistemas geram; "ME" termina a 3 pontos do CNPJ
      ...["COMERCIO", "DE", "ALIMENTOS", "BOM", "PRECO", "E", "CIA", "LTDA", "ME"].reduce<ItemPdf[]>((a, w) => {
        const x = a.length ? a[a.length - 1].x + a[a.length - 1].w + 2.2 : 80;
        return [...a, it_(w, x, 680, w.length * 4.3)];
      }, []),
      it_("33.333.333/0001-33", 290, 680), it_("500,00", 525, 680),
    ];
    expect(tabelaDoPdf([pag])).toEqual([["Cliente", "CNPJ", "Valor"], ["COMERCIO DE ALIMENTOS BOM PRECO E CIA LTDA ME", "33.333.333/0001-33", "500,00"]]);
  });
  it("explica quando o PDF não tem texto ou não tem tabela", () => {
    expect(() => tabelaDoPdf([[]])).toThrow(/imagem escaneada/);
    expect(() => tabelaDoPdf([[it_("Contrato de prestação de serviços", 50, 700)]])).toThrow(/cabeçalho da tabela/);
  });
});

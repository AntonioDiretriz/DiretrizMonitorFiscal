import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { montarContestacao } from "./contestacao";
import { gerarContestacaoPDF } from "./relatorio-contestacao-pdf";

const logo = new Uint8Array(readFileSync("src/assets/logo-diretriz-branco.png"));
const meta = { razaoSocial: "Disnove Ltda", nomeCurto: "DISNOVE MATRIZ", cnpj: "11811189000119", inscricaoEstadual: "001491792", periodoFiscal: "11/2026", numeroExtrato: "10787517-9", dataVencimento: "2026-12-28" };

async function textoDoPdf(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const paginas: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    paginas.push(c.items.map((t) => ("str" in t ? t.str : "")).join(" "));
  }
  return paginas;
}

describe("relatório de contestação em PDF", () => {
  it("sai com resumo, passo a passo e a tabela de notas, no prazo do extrato", async () => {
    const r = montarContestacao([
      { nNF: "220907", registro: "012.6.600564664-3", nomeEmitente: "Volkswagen 📦", icmsSefaz: 7135.57, icmsCalculado: 4770.49, itens: { calculada: true, itens: [{ ncm: "87089510", descricao: "KIT AIRBAG", valor: 24000, icms: null, cfop: "6949" }] } },
      { nNF: "1", icmsSefaz: 1000, icmsCalculado: 1000, itens: { calculada: true, itens: [{ ncm: "87089510", descricao: "PEÇA", valor: 5000, icms: null }] } },
    ], [], "2026-11-30");
    const paginas = await textoDoPdf(await gerarContestacaoPDF(r, meta, logo));
    expect(paginas).toHaveLength(2);
    expect(paginas[0]).toContain("Quanto pagar e quanto contestar");
    expect(paginas[0]).toContain("R$ 8.135,57");
    expect(paginas[0]).toContain("28/12/2026");
    expect(paginas[0]).toContain("Passo a passo no e-Fisco");
    expect(paginas[0]).toContain("01 / 02");
    expect(paginas[1]).toContain("10787517-9");
    expect(paginas[1]).toContain("012.6.600564664-3");
    expect(paginas[1]).toContain("2.365,08");
    expect(paginas[1]).toContain("TOTAL");
  }, 30_000);

  it("sem nada a contestar, sai numa página só mandando pagar o extrato", async () => {
    const r = montarContestacao([{ nNF: "1", icmsSefaz: 500, icmsCalculado: 500, itens: null }], [], "2026-11-30");
    const paginas = await textoDoPdf(await gerarContestacaoPDF(r, { ...meta, dataVencimento: null }, logo));
    expect(paginas).toHaveLength(1);
    expect(paginas[0]).toContain("Nenhuma nota a contestar");
    expect(paginas[0]).not.toContain("Passo a passo");
  }, 30_000);
});

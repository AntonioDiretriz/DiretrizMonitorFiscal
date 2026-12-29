import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { montarContestacao } from "./contestacao";
import { gerarContestacaoPDF } from "./relatorio-contestacao-pdf";
import { insightsDasNotas } from "./insights-ncm";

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

  it("com a análise, abre com o resumo e traz NCMs e conferência das notas no visual do modelo", async () => {
    const notas = [
      { nNF: "220907", registro: "012.6.600564664-3", cnpjEmitente: "1", nomeEmitente: "Volkswagen", vNF: 24000, icmsSefaz: 7135.57, icmsCalculado: 4770.49, diferenca: -2365.08,
        itens: { calculada: true, itens: [{ ncm: "87089510", descricao: "KIT AIRBAG", valor: 24000, icms: 4770.49, cfop: "6949", tratamento: "CALCULADO" as const, logicaNome: "ST" }] } },
      { nNF: "3755", cnpjEmitente: "2", nomeEmitente: "Volkswagen", vNF: 100775.23, icmsSefaz: 0, icmsCalculado: 0, diferenca: 0,
        itens: { calculada: true, itens: [{ ncm: "87032100", descricao: "VW/NIVUS", valor: 100775.23, icms: 0, tratamento: "SEM_COBRANCA" as const, logicaNome: null }] } },
    ];
    const r = montarContestacao(notas, [], "2026-11-30");
    const paginas = await textoDoPdf(await gerarContestacaoPDF(r, meta, logo, { notas, ncms: insightsDasNotas(notas, [], "11/2026") }));
    expect(paginas).toHaveLength(5);
    expect(paginas[0]).toContain("Resumo da auditoria");
    expect(paginas[0]).toContain("DIVERGÊNCIA FAVORÁVEL");
    expect(paginas[0]).toContain("8703.21.00");
    expect(paginas[1]).toContain("Quanto pagar e quanto contestar");
    expect(paginas[2]).toContain("Tributação dos principais NCMs");
    expect(paginas[2]).toContain("29,73%");
    expect(paginas[3]).toContain("Conferência de notas fiscais");
    expect(paginas[3]).toContain("MAIOR DIVERGÊNCIA");
    expect(paginas[4]).toContain("Notas a contestar");
    expect(paginas[4]).toContain("05 / 05");
  }, 30_000);
});

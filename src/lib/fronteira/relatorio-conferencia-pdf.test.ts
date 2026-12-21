import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { gerarConferenciaPDF, resumirNotas, type NotaRelatorio } from "./relatorio-conferencia-pdf";

const logo = new Uint8Array(readFileSync("src/assets/logo-diretriz-relatorio.png"));
const meta = { razaoSocial: "EMPRESA TESTE LTDA", periodoFiscal: "11/2026" };

function nota(p: Partial<NotaRelatorio> = {}): NotaRelatorio {
  return {
    nNF: "1",
    cnpjEmitente: "11222333000181",
    vNF: 1000,
    icmsSefaz: 100,
    icmsCalculado: 100,
    diferenca: 0,
    ...p,
  };
}

describe("resumirNotas", () => {
  it("separa cobranças acima, abaixo e dentro da tolerância de R$ 1,00", () => {
    const r = resumirNotas([
      nota({ icmsCalculado: 80, diferenca: -20 }),
      nota({ icmsCalculado: 130, diferenca: 30 }),
      nota({ icmsCalculado: 100.99, diferenca: 0.99 }),
    ]);
    expect(r.sefazMaior).toEqual({ quantidade: 1, valor: 20 });
    expect(r.sefazMenor).toEqual({ quantidade: 1, valor: 30 });
    expect(r.semDivergencia).toBe(1);
    expect(r.icmsSefaz).toBe(300);
    expect(r.diferenca).toBeCloseTo(10.99);
  });
});

describe("gerarConferenciaPDF", () => {
  it("gera uma página para poucas notas e pagina quando há muitas", async () => {
    const curto = await PDFDocument.load(await gerarConferenciaPDF([nota()], meta, logo));
    expect(curto.getPageCount()).toBe(1);
    const muitas = Array.from({ length: 100 }, (_, i) => nota({ nNF: String(i) }));
    const longo = await PDFDocument.load(await gerarConferenciaPDF(muitas, meta, logo));
    expect(longo.getPageCount()).toBeGreaterThan(2);
  });

  it("aceita sessão vazia e textos com caracteres fora do WinAnsi", async () => {
    await expect(gerarConferenciaPDF([], meta, logo)).resolves.toBeInstanceOf(Uint8Array);
    const dificil = nota({
      nomeEmitente: "AÇÚCAR & CIA 🚚 → Łódź",
      icmsXmlEditado: 90,
      motivoEdicao: `Linha 1\nLinha 2\t✅ ${"x".repeat(400)}`,
    });
    await expect(gerarConferenciaPDF([dificil], meta, logo)).resolves.toBeInstanceOf(Uint8Array);
  });
});

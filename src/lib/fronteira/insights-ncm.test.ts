import { describe, expect, it } from "vitest";
import { analisarNcms, fimDoPeriodo, insightsDasNotas, itensParaGuardar, tratamentoDoNcm, type ItemAnalisado } from "./insights-ncm";
import type { MemoriaCalculo, NotaXML } from "./fronteiraFiscal";
import { frasesNcm, type NotaRelatorio } from "./relatorio-conferencia-pdf";

const nota = (nNF: string, icmsSefaz: number, icmsCalculado: number): NotaRelatorio => ({
  nNF,
  cnpjEmitente: "1",
  vNF: 1000,
  icmsSefaz,
  icmsCalculado,
  diferenca: icmsCalculado - icmsSefaz,
});
const item = (
  ncm: string,
  valor: number,
  icms: number | null,
  p: Partial<ItemAnalisado> = {},
): ItemAnalisado => ({
  ncm,
  descricao: `Produto ${ncm}`,
  valor,
  icms,
  tratamento: "CALCULADO",
  logicaNome: "Antecipado",
  ...p,
});
const linha = (r: ReturnType<typeof analisarNcms>, ncm: string) =>
  r.linhas.find((l) => l.ncm === ncm)!;

describe("analisarNcms", () => {
  it("não aponta como cobrança a maior a nota que o sistema não calculou", () => {
    const r = analisarNcms(
      [nota("1", 500, 0), nota("2", 30, 20)],
      new Map([
        ["1|1", [item("11111111", 100, null, { tratamento: "A_CLASSIFICAR" })]],
        ["2|1", [item("22222222", 100, 20)]],
      ]),
    );
    expect(r.semCalculo).toEqual({ notas: 1, valor: 500 });
    const acima = frasesNcm(r).find((f) => f.includes("maior cobrança acima"));
    expect(acima).toContain("2222.22.22");
  });

  it("rateia a nota pelo ICMS calculado dos itens e preserva os totais", () => {
    const r = analisarNcms(
      [nota("1", 200, 100), nota("2", 50, 50)],
      new Map([
        ["1|1", [item("87089990", 100, 75), item("40111000", 900, 25)]],
        ["2|1", [item("87089990", 300, 50)]],
      ]),
    );
    expect(linha(r, "87089990")).toMatchObject({
      notas: 2,
      valorItens: 400,
      icmsSefaz: 200,
      icmsCalculado: 125,
      diferenca: -75,
    });
    expect(linha(r, "40111000")).toMatchObject({
      icmsSefaz: 50,
      icmsCalculado: 25,
      diferenca: -25,
    });
    expect(r.linhas.reduce((s, l) => s + l.diferenca, 0)).toBeCloseTo(-100);
    expect(r.notasRateadas).toBe(1);
  });

  it("rateia pelo valor dos itens quando a nota não foi calculada ou virou uso e consumo", () => {
    const itens = new Map([["1|1", [item("A", 250, null), item("B", 750, null)]]]);
    expect(linha(analisarNcms([nota("1", 100, 0)], itens), "B").icmsSefaz).toBe(75);
    const calculados = new Map([["1|1", [item("A", 250, 90), item("B", 750, 10)]]]);
    const uso = analisarNcms([{ ...nota("1", 100, 100), usoConsumo: true }], calculados);
    expect(linha(uso, "B").icmsSefaz).toBe(75);
  });

  it("não duplica os itens de nota repetida no extrato e conta as notas sem XML", () => {
    const r = analisarNcms(
      [nota("1", 10, 10), nota("1", 5, 5), nota("9", 1, 1)],
      new Map([["1|1", [item("A", 100, 15)]]]),
    );
    expect(linha(r, "A")).toMatchObject({ notas: 1, valorItens: 100, icmsSefaz: 15 });
    expect(r.notasSemItens).toBe(1);
  });

  it("destaca cobrança em nota só com NCM sem cobrança e NCM a classificar", () => {
    const r = analisarNcms(
      [nota("1", 80, 0), nota("2", 0, 0)],
      new Map([
        ["1|1", [item("12345678", 100, 0, { tratamento: "SEM_COBRANCA" })]],
        ["2|1", [item("87654321", 100, null, { tratamento: "A_CLASSIFICAR" })]],
      ]),
    );
    expect(r.cobradasSemCobranca).toEqual({ notas: 1, valor: 80 });
    expect(r.semCalculo).toEqual({ notas: 1, valor: 0 });
    const texto = frasesNcm(r).join("\n");
    expect(texto).toContain("1 nota só com NCMs classificados como sem cobrança");
    expect(texto).toContain("1 NCM ainda sem classificação na empresa: 8765.43.21");
  });
});

describe("adaptação à Plataforma", () => {
  const regimes = [
    { ncm: "8708", regime: "ST", vigencia_inicio: "2020-01-01", vigencia_fim: null },
    { ncm: "87089990", regime: "ISENTO", vigencia_inicio: "2026-12-01", vigencia_fim: null },
    { ncm: "40111000", regime: "ANTECIPACAO", vigencia_inicio: "2020-01-01", vigencia_fim: "2025-12-31" },
  ];
  it("tratamento pelo regime mais específico vigente no período", () => {
    expect(fimDoPeriodo("11/2026")).toBe("2026-11-30");
    expect(tratamentoDoNcm("87089990", "2026-11-30", regimes)).toEqual({ tratamento: "CALCULADO", logicaNome: "Substituição tributária" });
    expect(tratamentoDoNcm("87089990", "2026-12-31", regimes)).toEqual({ tratamento: "SEM_COBRANCA", logicaNome: null });
    expect(tratamentoDoNcm("40111000", "2026-11-30", regimes).tratamento).toBe("INDEFINIDO");
  });

  it("guarda os itens da nota e o ICMS por item só quando a lógica calcula item a item", () => {
    const xml = { itens: [{ ncm: "8708.99.90", xProd: "PARA-CHOQUE", vProdItem: 300, qCom: 1 }, { ncm: "40111000", xProd: "PNEU", vProdItem: 100, qCom: 1 }] } as unknown as NotaXML;
    expect(itensParaGuardar(xml, undefined, 50, true)).toEqual({
      calculada: true,
      itens: [{ ncm: "87089990", descricao: "PARA-CHOQUE", valor: 300, icms: null, cfop: null }, { ncm: "40111000", descricao: "PNEU", valor: 100, icms: null, cfop: null }],
      vST: 0,
      vDesc: 0,
    });
    const memoria = { pesoLegis: { itens: [{ bcItem: 30 }, { bcItem: 10 }] } } as unknown as MemoriaCalculo;
    expect(itensParaGuardar(xml, memoria, 50, true)!.itens.map((i) => i.icms)).toEqual([37.5, 12.5]);
    expect(itensParaGuardar(xml, memoria, 0, false)!.calculada).toBe(false);
    expect(itensParaGuardar(undefined, undefined, 0, true)).toBeNull();
  });

  it("analisa as notas pelos itens guardados e marca a nota não calculada", () => {
    const n = (nNF: string, sefaz: number, calc: number, itens: unknown) => ({ ...nota(nNF, sefaz, calc), itens: itens as never });
    const r = insightsDasNotas([
      n("1", 100, 80, { calculada: true, itens: [{ ncm: "87089990", descricao: "A", valor: 100, icms: null }] }),
      n("2", 60, 0, { calculada: false, itens: [{ ncm: "40111000", descricao: "B", valor: 50, icms: null }] }),
      n("3", 10, 10, null),
    ], regimes, "11/2026")!;
    expect(r.notasAnalisadas).toBe(2);
    expect(r.notasSemItens).toBe(1);
    expect(r.semCalculo).toEqual({ notas: 1, valor: 60 });
    expect(r.linhas.find((l) => l.ncm === "87089990")).toMatchObject({ tratamento: "CALCULADO", logicaNome: "Substituição tributária", diferenca: -20 });
    expect(insightsDasNotas([n("3", 10, 10, null)], regimes, "11/2026")).toBeNull();
  });

  describe("itens guardados com o cálculo por NCM da empresa", () => {
    const xml = {
      vDesc: 5, vST: 0,
      itens: [
        { ncm: "8708.99.90", xProd: "PARA-CHOQUE", vProdItem: 300, valorIcmsSt: 0, entradaFiscal: { numero_item: 1, cfop: "6.102" } },
        { ncm: "40111000", xProd: "PNEU", vProdItem: 100, valorIcmsSt: 2, entradaFiscal: { numero_item: 2, cfop: "6949" } },
      ],
    } as unknown as NotaXML;
    const memoria = { itensCalculo: [{ valor: 40.004 }, { valor: 0 }] } as unknown as MemoriaCalculo;

    it("grava ICMS, CFOP, ST retido dos itens e o tratamento de cada item", () => {
      const g = itensParaGuardar(xml, memoria, 40, true, (i) =>
        i === 0 ? { tratamento: "CALCULADO", logicaNome: "Autopeças" } : { tratamento: "SEM_COBRANCA", logicaNome: null },
      )!;
      expect(g).toMatchObject({ calculada: true, vDesc: 5, vST: 2 });
      expect(g.itens[0]).toEqual({ ncm: "87089990", descricao: "PARA-CHOQUE", valor: 300, icms: 40, numero: 1, cfop: "6102", tratamento: "CALCULADO", logicaNome: "Autopeças" });
      expect(g.itens[1]).toMatchObject({ cfop: "6949", tratamento: "SEM_COBRANCA", icms: 0 });
    });

    it("usa o tratamento gravado na análise por NCM", () => {
      const g = itensParaGuardar(xml, memoria, 40, true, () => ({ tratamento: "CALCULADO", logicaNome: "Autopeças" }))!;
      const r = insightsDasNotas([{ ...nota("1", 50, 40), itens: g }], regimes, "11/2026")!;
      expect(r.linhas.map((l) => [l.ncm, l.logicaNome])).toEqual([["87089990", "Autopeças"], ["40111000", "Autopeças"]]);
    });
  });
});

import { describe, expect, it } from "vitest";
import { contestacaoDa, dataISO, descreverItens, montarContestacao, sugerirContestacao, type NotaContestacao } from "./contestacao";
import type { RegimeNcm } from "./insights-ncm";

const regimes: RegimeNcm[] = [
  { ncm: "8708", regime: "ST", vigencia_inicio: "2020-01-01", vigencia_fim: null },
  { ncm: "85371090", regime: "ANTECIPACAO", vigencia_inicio: "2020-01-01", vigencia_fim: null },
  { ncm: "8516", regime: "DIFAL", vigencia_inicio: "2020-01-01", vigencia_fim: null },
] as RegimeNcm[];
const DATA = "2026-11-30";
const item = (ncm: string, descricao: string, valor: number, cfop = "6102") => ({ ncm, descricao, valor, icms: null, cfop });
const nota = (nNF: string, cobrado: number, declarado: number, itens: ReturnType<typeof item>[], extra: { vST?: number; vDesc?: number } = {}): NotaContestacao => ({
  nNF, registro: `R${nNF}`, nomeEmitente: `Forn ${nNF}`, icmsSefaz: cobrado, icmsCalculado: declarado,
  itens: { calculada: true, itens, vST: extra.vST ?? 0, vDesc: extra.vDesc ?? 0 },
});

describe("contestação do ICMS Fronteira", () => {
  it("descreve os itens como no relatório do fiscal", () => {
    expect(descreverItens([{ n: 1, descricao: "A" }])).toBe("Item 1 (A)");
    expect(descreverItens([{ n: 1, descricao: "A" }, { n: 2, descricao: "B" }])).toBe("Itens 1 e 2 (A E B)");
    expect(descreverItens([1, 2, 3, 4].map((n) => ({ n, descricao: "X" })))).toBe("Itens 1 a 4 (X)");
  });

  it("sugere o motivo pela regra de cada caso", () => {
    expect(sugerirContestacao(nota("1", 100, 60, [item("87089990", "KIT", 500, "6949")]), regimes, DATA).motivo).toBe("SIMPLES REMESSA");
    const st = sugerirContestacao(nota("2", 100, 0, [item("87089990", "TAMPA", 500)], { vST: 90 }), regimes, DATA);
    expect(st.motivo).toBe("214 - OUTROS");
    expect(st.resumo).toMatch(/já reteve a ST/);
    expect(st.texto).toMatch(/Valor declarado: R\$\s?0,00\.$/);
    expect(sugerirContestacao(nota("3", 100, 50, [item("87089990", "X", 500)], { vDesc: 40 }), regimes, DATA).resumo).toMatch(/desconto/);
    expect(sugerirContestacao(nota("4", 100, 70, [item("84713012", "NOTE", 5000, "6551")]), regimes, DATA).motivo).toBe("USO, CONSUMO E ATIVO FIXO");
    expect(sugerirContestacao(nota("5", 100, 70, [item("85166000", "FORNO", 900)]), regimes, DATA).motivo).toBe("USO, CONSUMO E ATIVO FIXO");
    expect(sugerirContestacao(nota("6", 100, 90, [item("85371090", "MODULO", 100), item("87089990", "PAINEL", 900)]), regimes, DATA).resumo).toMatch(/antecipação sem MVA/);
  });

  it("não sugere contestar diferença abaixo de R$ 1 nem nota sem cálculo", () => {
    expect(sugerirContestacao(nota("1", 100.5, 100, [item("87089990", "X", 1)]), regimes, DATA).contestar).toBe(false);
    const semCalculo = { ...nota("2", 100, 0, [item("87089990", "X", 1)]), itens: { calculada: false, itens: [] } };
    expect(sugerirContestacao(semCalculo, regimes, DATA).contestar).toBe(false);
  });

  it("a escolha da equipe prevalece; o que ficou em branco vem da sugestão", () => {
    const n = { ...nota("1", 100, 60, [item("87089990", "KIT", 500, "6949")]), contestacao: { contestar: false, texto: "  " } };
    const c = contestacaoDa(n, regimes, DATA);
    expect(c.contestar).toBe(false);
    expect(c.motivo).toBe("SIMPLES REMESSA");
    expect(c.texto).toMatch(/CFOP 6949/);
  });

  it("monta os totais, a composição e o resumo por motivo", () => {
    const r = montarContestacao([
      nota("1", 100, 60, [item("87089990", "KIT", 500, "6949")]),
      nota("2", 50, 0, [item("87089990", "TAMPA", 500)], { vST: 50 }),
      nota("3", 300, 300, [item("87089990", "PEÇA", 3000), item("85371090", "MODULO", 1000)]),
      { ...nota("4", 80, 20, [item("87089990", "X", 1)]), contestacao: { contestar: false } },
    ], regimes, DATA);
    expect(r.totalCobrado).toBe(530);
    expect(r.totalContestar).toBe(90);
    expect(r.totalPagar).toBe(440);
    expect(r.composicao.reduce((s, c) => s + c.valor, 0)).toBeCloseTo(440, 2);
    expect(r.porMotivo).toEqual([
      { motivo: "214 - OUTROS", valor: 50, notas: 1 },
      { motivo: "SIMPLES REMESSA", valor: 40, notas: 1 },
    ]);
    expect(r.notas.map((n) => n.nNF)).toEqual(["2", "1"]);
    expect(r.notas[0]).toMatchObject({ registro: "R2", cobrado: 50, declarado: 0, contestado: 50 });
    expect(r.comprovantes).toEqual(["Forn 2"]);
  });

  it("converte o vencimento do extrato para data do banco", () => {
    expect(dataISO("28/12/2026")).toBe("2026-12-28");
    expect(dataISO("2026-12-28T00:00:00")).toBe("2026-12-28");
    expect(dataISO("")).toBeNull();
  });
});

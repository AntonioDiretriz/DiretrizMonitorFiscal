import { describe, expect, it } from "vitest";
import { calcularAno, calcularMes, calcularTrimestre, guiasDoAno, mesVazio, provisaoMensal, quotas, type MesEntrada } from "@/lib/fiscal/lucro-presumido";

const m = (p: Partial<MesEntrada>): MesEntrada => ({ ...mesVazio(), ...p });

// Valores da planilha VILLE MARAGOGI 2026 (1º trimestre)
const t1: [MesEntrada, MesEntrada, MesEntrada] = [
  m({ rec_mercadorias: 252799.45, rec_monofasico: 35601, rec_servicos: 1583830.16, rec_aplicacoes: 3035.07 }),
  m({ rec_mercadorias: 131222.15, rec_monofasico: 17966.5, rec_servicos: 856691.53, rec_aplicacoes: 4709.78 }),
  m({ rec_mercadorias: 131092.25, rec_monofasico: 20892, rec_servicos: 647653.33, rec_aplicacoes: 142497.15, ret_ir: 26584.38 }),
];

describe("Lucro Presumido", () => {
  it("IR a pagar do 1º trimestre igual à planilha", () => {
    expect(calcularTrimestre(t1).irPagar).toBeCloseTo(280908.45, 1);
  });
  it("CSLL a pagar do 1º trimestre igual à planilha", () => {
    expect(calcularTrimestre(t1).csllPagar).toBeCloseTo(108828.61, 1);
  });
  it("PIS 0,65% e COFINS 3% sem monofásico (janeiro)", () => {
    const r = calcularMes(t1[0], 0.03);
    expect(r.pis).toBeCloseTo(11938.09, 1);
    expect(r.cofins).toBeCloseTo(55098.89, 1);
  });
  it("ISS usa a alíquota da empresa", () => {
    expect(calcularMes(t1[0], 0.03).iss).toBeCloseTo(47514.9, 1);
    expect(calcularMes(t1[0], 0.05).iss).toBeCloseTo(79191.51, 1);
  });
  it("sem excedente abaixo de R$ 1.250.000 no trimestre", () => {
    const r = calcularTrimestre([m({ rec_servicos: 1_000_000 })]);
    expect(r.excedente).toBe(0);
    expect(r.bcIr32).toBeCloseTo(320000);
  });
});

it("Receita Exterior presume como serviço (32%/32%) e não entra em PIS/COFINS/ISS", () => {
  const r = calcularMes({ ...mesVazio(), rec_exterior: 100000 }, 0.03);
  expect(r.pis).toBe(0);
  expect(r.cofins).toBe(0);
  expect(r.iss).toBe(0);
  const t = calcularTrimestre([{ ...mesVazio(), rec_exterior: 100000 }, mesVazio(), mesVazio()]);
  expect(t.receitaServicos).toBeCloseTo(100000, 2);
  expect(t.receitaMercadorias).toBe(0);
  expect(t.baseIr).toBeCloseTo(32000, 2);
  expect(t.baseCsll).toBeCloseTo(32000, 2);
});

it("guias a recolher: PIS/COFINS dia 25 do mês seguinte e IRPJ/CSLL no último dia útil após o trimestre", () => {
  const meses = Array.from({ length: 12 }, () => ({ ...mesVazio(), rec_servicos: 15000 }));
  const g = guiasDoAno(calcularAno(meses, 0.03), 2026);
  const pisJan = g.find((x) => x.tributo === "PIS" && x.mes === 0)!;
  expect(pisJan.valor).toBeCloseTo(97.5, 2);
  expect(pisJan.vencimento).toBe("2026-02-25");
  const irT3 = g.find((x) => x.tributo === "IRPJ" && x.mes === 8)!;
  expect(irT3.vencimento).toBe("2026-10-30"); // 31/10/2026 é sábado
  expect(irT3.valor).toBeCloseTo(45000 * 0.32 * 0.15, 2);
  expect(g.find((x) => x.tributo === "PIS" && x.mes === 11)!.vencimento).toBe("2027-01-25");
  expect(g.filter((x) => x.tributo === "IRPJ")).toHaveLength(4);
});

it("provisão mensal igual ao modelo da planilha e soma o imposto do trimestre", () => {
  // Documento "BELEZA 2026": fevereiro a abril
  const meses = [59658.34, 47992.52, 81274.11, 71864.52].map((v) => ({ ...mesVazio(), rec_mercadorias: v }));
  const p = provisaoMensal(Array.from({ length: 12 }, (_, i) => meses[i] ?? mesVazio()));
  expect(p[1].irpj).toBeCloseTo(575.91, 2);
  expect(p[2].irpj).toBeCloseTo(975.29, 2);
  expect(p[3].irpj).toBeCloseTo(862.37, 2);
  expect(p[1].csll).toBeCloseTo(518.32, 2);
  expect(p[0].irpj + p[1].irpj + p[2].irpj).toBeCloseTo(2267.1, 2);
});
it("quotas: até 3, nenhuma abaixo de R$ 1.000", () => {
  expect(quotas(1999)).toEqual([]);
  expect(quotas(2267.1)).toHaveLength(2);
  expect(quotas(3325.31)[0]).toBeCloseTo(1108.44, 2);
});

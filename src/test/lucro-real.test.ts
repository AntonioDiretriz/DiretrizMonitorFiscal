import { describe, expect, it } from "vitest";
import { calcularLucroReal, guiasLR, mesVazioLR, posicaoLR, type MesLR } from "@/lib/fiscal/lucro-real";
import { REGRAS_FIXAS, calcularAno, mesVazio, type CampoEntrada, type TipoReceita } from "@/lib/fiscal/lucro-presumido";

const ano = (lucros: number[], extra: Partial<MesLR>[] = []) =>
  Array.from({ length: 12 }, (_, i): MesLR => ({ ...mesVazioLR(), lucro: lucros[i] ?? null, ...extra[i] }));
const zero = { prejuizo: 0, baseNegativa: 0 };

// Planilha "IRPJ CSLL 2026" (linhas 72, 27 da aba IRPJ e 25 da aba CSLL)
const LUCROS = [188649.25, 212012.02, 75002.86, 23488.11, -80982.22, -274742.69, -27119.8, -199873.22];

describe("Lucro Real por estimativa", () => {
  const r = calcularLucroReal(ano(LUCROS), zero);
  it("IRPJ a pagar igual à planilha", () => {
    [45162.3125, 51003.005, 16750.715, 3872.0275, -22245.555, -92931.2275, -99341.9305, -116788.06]
      .forEach((v, i) => expect(r[i].irPagar).toBeCloseTo(v, 2));
  });
  it("CSLL a pagar igual à planilha", () => {
    [16978.4325, 19081.0818, 6750.2574, 2113.9299, -7288.3998, -32015.2419, -34456.0239, -44923.7016]
      .forEach((v, i) => expect(r[i].csllPagar).toBeCloseTo(v, 2));
  });
  it("provisão contábil igual à planilha (linha 34 do IRPJ e 32 da CSLL)", () => {
    expect(r[5].irProvisao).toBeCloseTo(-70685.6725, 2);
    expect(r[5].csllProvisao).toBeCloseTo(-24726.8421, 2);
  });
  it("mês com suspensão não gera guia e só calcula até o último mês informado", () => {
    expect(r).toHaveLength(8);
    const g = guiasLR(r, 2026);
    expect(g.filter((x) => x.valor > 0)).toHaveLength(8);
    expect(g[0]).toMatchObject({ tributo: "IRPJ", vencimento: "2026-02-27" }); // 28/02/2026 é sábado
    expect(posicaoLR(r).irpj.saldo).toBeCloseTo(-116788.06, 2);
  });
  it("prejuízo anterior limitado a 30% do lucro e ao saldo", () => {
    const x = calcularLucroReal(ano([100000]), { prejuizo: 500000, baseNegativa: 10000 })[0];
    expect(x.baseIr).toBeCloseTo(70000, 2);
    expect(x.baseCsll).toBeCloseTo(90000, 2);
  });
  it("adições, exclusões, PAT (limite de 4%), retenção e pagamento", () => {
    const m = ano([100000], [{ adicoes: 10000, exclusoes: 5000, refeicoes_pat: 100000, irrf: 1000, irpj_pago: 500 }]);
    const x = calcularLucroReal(m, zero);
    expect(x[0].baseIr).toBe(105000);
    expect(x[0].deducoesIr).toBeCloseTo(105000 * 0.15 * 0.04, 2);
    const pagar = 105000 * 0.15 + 8500 - 630 - 1000;
    expect(x[0].irPagar).toBeCloseTo(pagar, 2);
    expect(guiasLR(x, 2026)[0].aberto).toBeCloseTo(pagar - 500, 2);
  });
});

describe("Tipos de receita (Lucro Presumido)", () => {
  const tipo = (p: Partial<TipoReceita>): TipoReceita => ({ id: "t", nome: "T", presuncao_irpj: 0.32, presuncao_csll: 0.32, incide_pis: true, incide_cofins: true, incide_iss: true, ativo: true, ...p });
  const vazios = Array.from({ length: 12 }, mesVazio);
  it("Royalties: 32%, com PIS/COFINS e sem ISS", () => {
    const r = calcularAno(vazios, 0.03, [tipo({ incide_iss: false })], [{ t: 100000 }]);
    expect(r.mensal[0].pis).toBeCloseTo(650, 2);
    expect(r.mensal[0].cofins).toBeCloseTo(3000, 2);
    expect(r.mensal[0].iss).toBe(0);
    expect(r.trimestral[0].baseIr).toBeCloseTo(32000, 2);
    expect(r.trimestral[0].baseCsll).toBeCloseTo(32000, 2);
    expect(r.totais.receita).toBe(100000);
  });
  it("igual à receita de serviços quando a regra é a mesma, inclusive no excedente", () => {
    const a = calcularAno(vazios, 0.03, [tipo({})], [{ t: 3_000_000 }]);
    const b = calcularAno([{ ...mesVazio(), rec_servicos: 3_000_000 }], 0.03);
    expect(a.totais).toEqual(b.totais);
  });
  it("presunção própria (16%/12%) com excedente", () => {
    const t = calcularAno(vazios, 0.03, [tipo({ presuncao_irpj: 0.16, presuncao_csll: 0.12 })], [{ t: 2_250_000 }]).trimestral[0];
    expect(t.bcIrOutros).toBeCloseTo(1_250_000 * 0.16 + 1_000_000 * 0.176, 2);
    expect(t.csllOutros).toBeCloseTo(270_000, 2);
    expect(t.baseIr).toBeCloseTo(t.bcIrOutros, 2);
  });
  it("tipo integral entra 100% na base e fora da receita bruta", () => {
    const r = calcularAno(vazios, 0.03, [tipo({ presuncao_irpj: 1, presuncao_csll: 1, incide_pis: false, incide_cofins: false, incide_iss: false })], [{ t: 1000 }]);
    expect(r.trimestral[0].baseIr).toBe(1000);
    expect(r.totais.receita).toBe(0);
  });
});

it("a regra exibida nas receitas fixas é a que o cálculo aplica", () => {
  for (const [campo, regra] of Object.entries(REGRAS_FIXAS)) {
    const r = calcularAno([{ ...mesVazio(), [campo as CampoEntrada]: 1000 }], 0.03);
    const t = r.trimestral[0], m = r.mensal[0];
    expect(regra, campo).toContain(`IRPJ ${t.baseIr / 10}% · CSLL ${t.baseCsll / 10}%`);
    const com = regra.split(" · sem ")[0];
    expect([com.includes("PIS"), com.includes("COFINS"), com.includes("ISS")], campo).toEqual([m.pis > 0, m.cofins > 0, m.iss > 0]);
  }
});

import { describe, expect, it } from "vitest";
import { ANEXOS, PREMISSAS_PADRAO, aliquotaEfetiva, simular, type Premissas } from "@/lib/fiscal/simples-nacional";
import { calcularAno, mesVazio, type MesEntrada } from "@/lib/fiscal/lucro-presumido";

const ano = (m: Partial<MesEntrada>) => Array.from({ length: 12 }, () => ({ ...mesVazio(), ...m }));
const sim = (m: Partial<MesEntrada>, pr: Partial<Premissas> = {}, anterior: Partial<MesEntrada> | null = m) =>
  simular({ ano: 2026, atual: { meses: ano(m), extras: [] }, anterior: anterior && { meses: ano(anterior), extras: [] }, iss: 0.05, tipos: [], cfg: { ano: 2026 }, premissas: { ...PREMISSAS_PADRAO, ...pr } });

describe("Simples Nacional", () => {
  it("partilha de todas as faixas soma 100%", () => {
    for (const [a, fs] of Object.entries(ANEXOS)) fs.forEach((f, i) => expect(Object.values(f.partilha).reduce((s, v) => s + v, 0), `${a}/${i + 1}`).toBeCloseTo(100, 2));
  });
  it("alíquota efetiva não salta na troca de faixa (exceto na 6ª, sem ISS/ICMS)", () => {
    for (const a of ["I", "II", "III", "IV", "V"] as const) for (const r of [180000, 360000, 720000, 1800000])
      expect(aliquotaEfetiva(a, r + 0.01).aliquota, `${a} ${r}`).toBeCloseTo(aliquotaEfetiva(a, r).aliquota, 3);
  });
  it("Anexo III com Fator R de 28%; Anexo V abaixo disso", () => {
    expect(sim({ rec_servicos: 30000 }, { folhaMensal: 8400 }).meses[0].aliquota).toBeCloseTo((360000 * 0.112 - 9360) / 360000, 6);
    expect(sim({ rec_servicos: 30000 }, { folhaMensal: 8000 }).meses[0].aliquota).toBeCloseTo((360000 * 0.18 - 4500) / 360000, 6);
  });
  it("monofásico não paga PIS/COFINS e exportação não paga PIS/COFINS/ISS no DAS", () => {
    expect(sim({ rec_monofasico: 10000 }).meses[0].das).toBeCloseTo(10000 * 0.04 * (1 - 0.155), 4);
    expect(sim({ rec_exterior: 10000 }, { anexos: { rec_exterior: "III" } }).meses[0].das).toBeCloseTo(10000 * 0.06 * (1 - 0.491), 4);
  });
  it("empresa nova: receita do 1º mês × 12", () => {
    const s = sim({ rec_mercadorias: 20000 }, {}, null);
    expect(s.origemRbt12).toBe("inicio");
    expect(s.meses[0].rbt12).toBe(240000);
    expect(s.meses[5].rbt12).toBeCloseTo(240000, 6);
  });
  it("receita anterior informada sai da conta mês a mês", () => {
    const s = sim({ rec_mercadorias: 20000 }, { rbt12Anterior: 120000 }, null);
    expect(s.meses[0].rbt12).toBeCloseTo(120000, 6);
    expect(s.meses[6].rbt12).toBeCloseTo(6 * 10000 + 6 * 20000, 6);
  });
  it("Presumido: soma encargos e ICMS e ignora retenções e aplicações", () => {
    const s = sim({ rec_mercadorias: 100000, rec_aplicacoes: 5000, ret_ir: 900, pis_deduzir: 50 }, { folhaMensal: 10000, encargosPct: 28, icmsPct: 5 });
    expect(s.presumido.impostos).toBeCloseTo(calcularAno(ano({ rec_mercadorias: 100000 }), 0.05, [], [], { ano: 2026 }).totais.impostos, 4);
    expect(s.presumido.encargos).toBeCloseTo(33600, 4);
    expect(s.presumido.icms).toBeCloseTo(60000, 4);
    expect(s.trimestres.reduce((t, x) => t + x.presumido, 0)).toBeCloseTo(s.presumido.total, 4);
    expect(s.trimestres.reduce((t, x) => t + x.simples, 0)).toBeCloseTo(s.simples.total, 4);
  });
  it("acima do limite não pode optar; acima do sublimite paga ISS por fora", () => {
    expect(sim({ rec_servicos: 410000 }).impedimento).toContain("mercado interno");
    expect(sim({ rec_exterior: 410000 }).impedimento).toContain("exportação");
    const s = sim({ rec_servicos: 320000 });
    expect(s.impedimento).toBeNull();
    expect(s.simples.issIcmsFora).toBeCloseTo(320000 * 12 * 0.05, 2);
  });
});

import { describe, expect, it } from "vitest";
import { ANEXOS, PREMISSAS_PADRAO, aliquotaEfetiva, descontosProLabore, simular, simularProLaboreMaior, type Premissas } from "@/lib/fiscal/simples-nacional";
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
  it("mercadoria com ICMS-ST e/ou PIS/COFINS monofásico tira as parcelas do DAS (Anexo I, 1ª faixa)", () => {
    const das = (pr: Partial<Premissas>) => sim({ rec_mercadorias: 10000 }, pr).meses[0].das;
    expect(das({})).toBeCloseTo(10000 * 0.04, 4);
    expect(das({ st: { rec_mercadorias: true } })).toBeCloseTo(10000 * 0.04 * (1 - 0.34), 4);
    expect(das({ monofasico: { rec_mercadorias: true } })).toBeCloseTo(10000 * 0.04 * (1 - 0.155), 4);
    expect(das({ st: { rec_mercadorias: true }, monofasico: { rec_mercadorias: true } })).toBeCloseTo(10000 * 0.04 * (1 - 0.495), 4);
    // O campo monofásico pode ser desmarcado
    expect(sim({ rec_monofasico: 10000 }, { monofasico: { rec_monofasico: false } }).meses[0].das).toBeCloseTo(10000 * 0.04, 4);
  });
  it("ICMS-ST sai do ICMS do Presumido; serviço não vira mercadoria", () => {
    const st = sim({ rec_mercadorias: 100000 }, { icmsPct: 5, st: { rec_mercadorias: true } });
    expect(st.presumido.icms).toBe(0);
    expect(st.receitaComIcms).toBe(0);
    expect(sim({ rec_mercadorias: 100000 }, { icmsPct: 5 }).receitaComIcms).toBe(1200000);
    // Serviço no Anexo III ignora as marcações de mercadoria
    const serv = (pr: Partial<Premissas>) => sim({ rec_servicos: 10000 }, { anexos: { rec_servicos: "III" }, ...pr }).meses[0].das;
    expect(serv({ st: { rec_servicos: true }, monofasico: { rec_servicos: true } })).toBeCloseTo(serv({}), 6);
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

describe("Sócio na simulação", () => {
  it("INSS de 11% até o teto e IR de 2026", () => {
    expect(descontosProLabore(5000)).toMatchObject({ ir: 0 });
    expect(descontosProLabore(5000).inss).toBeCloseTo(550, 2);
    expect(descontosProLabore(20000).inss).toBeCloseTo(932.31, 2);
    expect(descontosProLabore(20000).ir).toBeCloseTo((20000 - 932.3105) * 0.275 - 908.73, 2);
    // Entre 5.000 e 7.350 a redução diminui: 5.900 → 193,06
    expect(descontosProLabore(5900).ir).toBeCloseTo((5900 - 649) * 0.275 - 908.73 - 193.0645, 2);
    expect(descontosProLabore(0)).toEqual({ inss: 0, ir: 0 });
  });
  it("pró-labore conta no Fator R e paga 20% de INSS no Presumido", () => {
    const s = sim({ rec_servicos: 30000 }, { folhaMensal: 3000, proLabore: 5400, socios: 2 });
    expect(s.meses[0].fatorR).toBeCloseTo(0.28, 6);
    expect(s.folhaParaAnexoIII).toBeNull();
    expect(s.presumido.encargos).toBeCloseTo((3000 * 0.278 + 5400 * 0.2) * 12, 2);
    expect(s.socio.inss).toBeCloseTo(5400 * 0.11 * 12, 2);
    expect(s.trimestres.reduce((t, x) => t + x.presumido, 0)).toBeCloseTo(s.presumido.total, 2);
    expect(s.trimestres.reduce((t, x) => t + x.simples, 0)).toBeCloseTo(s.simples.total, 2);
  });
  it("sugere o pró-labore que leva ao Anexo III e mostra o ganho líquido", () => {
    const m = Array.from({ length: 12 }, () => ({ ...mesVazio(), rec_servicos: 30000 }));
    const e = { ano: 2026, atual: { meses: m, extras: [] }, anterior: { meses: m, extras: [] }, iss: 0.05, tipos: [], cfg: { ano: 2026 }, premissas: { ...PREMISSAS_PADRAO, folhaMensal: 2000, proLabore: 1621 } };
    const r = simularProLaboreMaior(e, simular(e))!;
    expect(r.proLabore).toBeCloseTo(6400, 2);
    expect(r.simulacao.meses.every((x) => x.fatorR! >= 0.28)).toBe(true);
    expect(r.ganho).toBeCloseTo(simular(e).simples.total - r.simulacao.simples.total, 6);
  });
  it("sócio impeditivo e outras empresas barram o Simples", () => {
    expect(sim({ rec_servicos: 10000 }, { socioImpeditivo: true }).impedimento).toContain("sócio");
    expect(sim({ rec_servicos: 100000 }, { receitaOutrasEmpresas: 3_700_000 }).impedimento).toContain("outras empresas");
    expect(sim({ rec_servicos: 100000 }, { receitaOutrasEmpresas: 3_000_000 }).impedimento).toBeNull();
  });
});

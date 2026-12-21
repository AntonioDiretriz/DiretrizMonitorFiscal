import { describe, it, expect } from "vitest";
import { etapaDoAviso, faixas, janelaDaEtapa, normalizarDias } from "../../supabase/functions/send-expiry-emails/etapas";

const somar = (data: string, dias: number) => new Date(Date.parse(data + "T00:00:00Z") + dias * 86_400_000).toISOString().slice(0, 10);

/** Roda o envio todo dia e devolve em quantos dias antes do vencimento saiu e-mail. */
function simular(vencimento: string, diasAntes: number, dias?: number[], falhaEm: number[] = [], enviados: { em: string; dias: number }[] = []) {
  const antes = enviados.length;
  for (let d = diasAntes; d >= -3; d--) {
    const hoje = somar(vencimento, -d);
    const t = etapaDoAviso(hoje, vencimento, dias);
    if (!t) continue;
    const limite = somar(hoje, -janelaDaEtapa(t.tier));
    if (enviados.some((e) => e.dias >= t.tier.de && e.dias <= t.tier.ate && e.em >= limite)) continue;
    if (falhaEm.includes(d)) continue; // envio que falha não deixa registro
    enviados.push({ em: hoje, dias: t.dias });
  }
  return enviados.slice(antes).map((e) => e.dias);
}

describe("avisos de vencimento", () => {
  it("sem configuração, envia exatamente em 30, 15 e 7 dias", () => expect(simular("2027-03-10", 120)).toEqual([30, 15, 7]));
  it("avisa uma vez por etapa quando o cadastro é tardio", () => expect(simular("2027-03-10", 20)).toEqual([20, 15, 7]));
  it("tenta de novo no dia seguinte quando o envio falha", () => expect(simular("2027-03-10", 90, undefined, [30, 7])).toEqual([29, 15, 6]));
  it("não avisa antes da primeira etapa nem depois de vencer", () => {
    expect(etapaDoAviso("2027-01-01", "2027-02-01")).toBeNull();
    expect(etapaDoAviso("2027-01-02", "2027-01-01")).toBeNull();
  });
  it("segue os dias escolhidos pelo escritório, sem repetir", () => {
    expect(simular("2027-06-30", 120, [90, 60, 30, 15, 7, 3, 1])).toEqual([90, 60, 30, 15, 7, 3, 1]);
    expect(simular("2027-06-30", 120, [90])).toEqual([90]);
    expect(simular("2027-06-30", 120, [10, 45])).toEqual([45, 10]);
  });
  it("documento renovado todo mês volta a ser avisado no ciclo seguinte", () => {
    const enviados: { em: string; dias: number }[] = [];
    expect(simular("2027-03-10", 30, undefined, [], enviados)).toEqual([30, 15, 7]);
    expect(simular("2027-04-09", 29, undefined, [], enviados)).toEqual([29, 15, 7]);
  });
  it("ignora valores inválidos e não deixa buraco entre as faixas", () => {
    expect(normalizarDias([7, 7, 0, 200, 1.5, "15"])).toEqual([15, 7]);
    expect(normalizarDias([])).toEqual([30, 15, 7]);
    expect(faixas([30, 15, 7])).toEqual([{ etapa: 30, de: 16, ate: 30 }, { etapa: 15, de: 8, ate: 15 }, { etapa: 7, de: 0, ate: 7 }]);
  });
});

import { describe, it, expect } from "vitest";
import { DIAS_DO_CICLO, FAIXA_ETAPA, etapaDoAviso } from "../../supabase/functions/send-expiry-emails/etapas";

const somar = (data: string, dias: number) => new Date(Date.parse(data + "T00:00:00Z") + dias * 86_400_000).toISOString().slice(0, 10);

/** Roda o envio todo dia e devolve em quantos dias antes do vencimento saiu e-mail. */
function simular(vencimento: string, diasAntes: number, falhaEm: number[] = []) {
  const enviados: { em: string; dias: number }[] = [];
  for (let d = diasAntes; d >= -3; d--) {
    const hoje = somar(vencimento, -d);
    const t = etapaDoAviso(hoje, vencimento);
    if (!t) continue;
    const f = FAIXA_ETAPA[t.tier];
    const limite = somar(hoje, -DIAS_DO_CICLO);
    if (enviados.some((e) => e.dias >= f.de && e.dias <= f.ate && e.em >= limite)) continue;
    if (falhaEm.includes(d)) continue; // envio que falha não deixa registro
    enviados.push({ em: hoje, dias: t.dias });
  }
  return enviados.map((e) => e.dias);
}

describe("avisos de vencimento", () => {
  it("envia exatamente em 30, 15 e 7 dias", () => expect(simular("2027-03-10", 90)).toEqual([30, 15, 7]));
  it("avisa uma vez por etapa quando o cadastro é tardio", () => expect(simular("2027-03-10", 20)).toEqual([20, 15, 7]));
  it("tenta de novo no dia seguinte quando o envio falha", () => expect(simular("2027-03-10", 90, [30, 7])).toEqual([29, 15, 6]));
  it("não avisa antes de 30 dias nem depois de vencer", () => {
    expect(etapaDoAviso("2027-01-01", "2027-02-01")).toBeNull();
    expect(etapaDoAviso("2027-01-02", "2027-01-01")).toBeNull();
  });
});

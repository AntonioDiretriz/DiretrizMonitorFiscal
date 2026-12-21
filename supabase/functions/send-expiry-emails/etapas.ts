/** Etapas de aviso antes do vencimento: um e-mail por etapa (ex.: 30, 15 e 7 dias). */
export const DIAS_PADRAO = [30, 15, 7];
export const MAX_DIAS = 90;

/** Dias válidos, sem repetição, do maior para o menor. Sem nenhum válido, vale o padrão. */
export function normalizarDias(dias?: readonly unknown[] | null): number[] {
  const ok = [...new Set((dias ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= MAX_DIAS);
  return ok.length ? ok.sort((a, b) => b - a) : [...DIAS_PADRAO];
}

export type Etapa = { etapa: number; de: number; ate: number };

/** Dias que faltam cobertos por cada etapa, sem buracos nem sobreposição. */
export function faixas(dias?: readonly unknown[] | null): Etapa[] {
  const d = normalizarDias(dias);
  return d.map((etapa, i) => ({ etapa, ate: etapa, de: i + 1 < d.length ? d[i + 1] + 1 : 0 }));
}

/** Aviso mais antigo que isto é de outro ciclo (antes da renovação). */
export const janelaDaEtapa = (e: Etapa) => e.ate - e.de + 2;

/** Dias de calendário entre duas datas AAAA-MM-DD. */
export const diasEntre = (de: string, ate: string) =>
  Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / 86_400_000);

export function etapaDoAviso(hoje: string, vencimento: string, dias?: readonly unknown[] | null): { dias: number; tier: Etapa } | null {
  const faltam = diasEntre(hoje, vencimento);
  const tier = faixas(dias).find((e) => faltam >= e.de && faltam <= e.ate);
  return tier ? { dias: faltam, tier } : null;
}

/** Etapas de aviso antes do vencimento: um e-mail por etapa (30, 15 e 7 dias). */
export type Etapa = 30 | 15 | 7;

/** Dias que faltam cobertos por cada etapa, sem buracos nem sobreposição. */
export const FAIXA_ETAPA: Record<Etapa, { de: number; ate: number }> = {
  30: { de: 16, ate: 30 },
  15: { de: 8, ate: 15 },
  7: { de: 0, ate: 7 },
};

/** Um aviso mais antigo que isto é de outro ciclo (antes da renovação). */
export const DIAS_DO_CICLO = 45;

/** Dias de calendário entre duas datas AAAA-MM-DD. */
export const diasEntre = (de: string, ate: string) =>
  Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / 86_400_000);

export function etapaDoAviso(hoje: string, vencimento: string): { dias: number; tier: Etapa } | null {
  const dias = diasEntre(hoje, vencimento);
  const tier = ([30, 15, 7] as Etapa[]).find((e) => dias >= FAIXA_ETAPA[e].de && dias <= FAIXA_ETAPA[e].ate);
  return tier === undefined ? null : { dias, tier };
}

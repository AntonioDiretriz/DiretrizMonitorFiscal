export interface PeriodoVigencia {
  id: string;
  vigencia_inicio: string;
  vigencia_fim: string | null;
}

/** Valida a correção de uma vigência: fim não antes do início e sem sobrepor outras do mesmo NCM. */
export function validarVigencia(
  id: string,
  inicio: string,
  fim: string | null,
  outras: PeriodoVigencia[],
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return "Informe a data de início.";
  if (fim && !/^\d{4}-\d{2}-\d{2}$/.test(fim)) return "Data de fim inválida.";
  if (fim && fim < inicio) return "A data de fim não pode ser anterior ao início.";
  const sobrepoe = outras.some(
    (o) =>
      o.id !== id &&
      o.vigencia_inicio <= (fim ?? "9999-12-31") &&
      (o.vigencia_fim ?? "9999-12-31") >= inicio,
  );
  return sobrepoe
    ? "As datas se sobrepõem a outra vigência deste NCM. Corrija a outra vigência primeiro."
    : null;
}

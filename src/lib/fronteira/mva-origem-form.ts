// Formulário das MVAs do NCM por origem (demais fornecedores e montadora) × alíquota
// interestadual. Módulo puro, usado pelos diálogos de classificação de NCM.

import { parseInputNumber } from "./logicas-calculo";
import { ALIQUOTAS_INTERESTADUAIS, lerMvaPorOrigem, mvaAjustada } from "./mva-origem";

export interface GrupoMvaForm {
  original: string;
  "4": string;
  "7": string;
  "12": string;
}
export interface MvaForm {
  demais: GrupoMvaForm;
  diferenciarMontadora: boolean;
  montadora: GrupoMvaForm;
}

const grupoVazio = (): GrupoMvaForm => ({ original: "", "4": "", "7": "", "12": "" });
export const mvaFormVazio = (): MvaForm => ({
  demais: grupoVazio(),
  diferenciarMontadora: false,
  montadora: grupoVazio(),
});

const txt = (n: unknown) => (Number(n) > 0 ? String(n).replace(".", ",") : "");

function grupoDe(
  salvo: unknown,
  valores: Partial<Record<string, number>> | undefined,
): GrupoMvaForm {
  const o = (salvo ?? {}) as Record<string, unknown>;
  return {
    original: txt(o.original),
    "4": txt(valores?.["4"]),
    "7": txt(valores?.["7"]),
    "12": txt(valores?.["12"]),
  };
}

export function mvaFormDeParametros(p: Record<string, unknown> | null | undefined): MvaForm {
  const m = lerMvaPorOrigem(p);
  if (!m) return mvaFormVazio();
  const salvo = (p?.mva_por_origem ?? {}) as Record<string, unknown>;
  return {
    demais: grupoDe(salvo.demais, m.demais),
    diferenciarMontadora: !!m.montadora,
    montadora: m.montadora ? grupoDe(salvo.montadora, m.montadora) : grupoVazio(),
  };
}

/** Preenche 4%, 7% e 12% a partir da MVA original e da alíquota interna (% , ex. 20,5). */
export function ajustarGrupo(g: GrupoMvaForm, aliqInterna: number): GrupoMvaForm {
  const original = parseInputNumber(g.original);
  if (!(original > 0) || !(aliqInterna > 0 && aliqInterna < 100)) return g;
  const r = { ...g };
  for (const a of ALIQUOTAS_INTERESTADUAIS)
    r[String(a) as "4"] = txt(mvaAjustada(original, a, aliqInterna));
  return r;
}

const preenchido = (g: GrupoMvaForm) =>
  ALIQUOTAS_INTERESTADUAIS.some((a) => g[String(a) as "4"].trim());

function erroGrupo(g: GrupoMvaForm, nome: string): string | null {
  if (g.original.trim() && !(parseInputNumber(g.original) > 0))
    return `MVA original (${nome}) inválida.`;
  for (const a of ALIQUOTAS_INTERESTADUAIS) {
    const v = g[String(a) as "4"].trim();
    if (!v) return `Informe a MVA de ${a}% (${nome}).`;
    if (!(parseInputNumber(v) > 0)) return `MVA de ${a}% (${nome}) inválida.`;
  }
  return null;
}

export function erroMvaForm(f: MvaForm): string | null {
  const algum = preenchido(f.demais) || f.demais.original.trim();
  if (!algum && !f.diferenciarMontadora) return null; // sem MVA no NCM: vale a tabela geral
  return (
    erroGrupo(f.demais, "demais fornecedores") ??
    (f.diferenciarMontadora ? erroGrupo(f.montadora, "montadora") : null)
  );
}

function grupoParaSalvar(g: GrupoMvaForm) {
  const r: Record<string, number> = {};
  const original = parseInputNumber(g.original);
  if (original > 0) r.original = original;
  for (const a of ALIQUOTAS_INTERESTADUAIS) r[String(a)] = parseInputNumber(g[String(a) as "4"]);
  return r;
}

/** parametros.mva_por_origem, ou null quando o NCM não tem MVA própria. */
export function mvaPorOrigemParaSalvar(f: MvaForm): Record<string, unknown> | null {
  if (!preenchido(f.demais)) return null;
  return {
    demais: grupoParaSalvar(f.demais),
    ...(f.diferenciarMontadora ? { montadora: grupoParaSalvar(f.montadora) } : {}),
  };
}

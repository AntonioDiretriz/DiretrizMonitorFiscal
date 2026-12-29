// Copiar o perfil fiscal de uma empresa para outra (ex.: da matriz para as filiais). Módulo puro.

export interface PerfilOrigem {
  empresa_id: string;
  vigencia_inicio: string;
  cnae: string | null;
  porte: string | null;
  regime: string | null;
  aliquota_interna_default: number | null;
  sistematicas_especiais: string[] | null;
  flags: Record<string, unknown> | null;
}

export interface EmpresaOpcao {
  id: string;
  razao_social: string;
  cnpj: string | null;
}

const raiz = (cnpj: string | null | undefined) => (cnpj ?? "").replace(/\D/g, "").padStart(14, "0").slice(0, 8);

/** Mesma raiz de CNPJ (matriz e filiais da mesma empresa). */
export const mesmoGrupo = (a: string | null | undefined, b: string | null | undefined) =>
  !!(a ?? "").replace(/\D/g, "") && !!(b ?? "").replace(/\D/g, "") && raiz(a) === raiz(b);

/** Empresas que podem ser origem: as do mesmo grupo (matriz/filiais) primeiro, depois por nome. */
export function ordenarOrigens(empresas: EmpresaOpcao[], destino: EmpresaOpcao | null): EmpresaOpcao[] {
  return empresas
    .filter((e) => e.id !== destino?.id)
    .sort((a, b) => {
      const ga = mesmoGrupo(a.cnpj, destino?.cnpj) ? 0 : 1;
      const gb = mesmoGrupo(b.cnpj, destino?.cnpj) ? 0 : 1;
      return ga - gb || a.razao_social.localeCompare(b.razao_social);
    });
}

/** Véspera de uma data AAAA-MM-DD (fim da vigência anterior). */
export function vespera(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Linha do novo perfil na empresa de destino, igual ao da origem, a partir de `inicio`. */
export function perfilCopiado(origem: PerfilOrigem, empresaId: string, inicio: string) {
  return {
    empresa_id: empresaId,
    cnae: origem.cnae,
    porte: origem.porte,
    regime: origem.regime,
    aliquota_interna_default: origem.aliquota_interna_default,
    sistematicas_especiais: origem.sistematicas_especiais ?? [],
    // Inclui as montadoras cadastradas na origem.
    flags: origem.flags ?? {},
    vigencia_inicio: inicio,
    vigencia_fim: null,
  };
}

/** Erro que impede a cópia, ou null. `vigenteInicio` é o início do perfil vigente do destino. */
export function erroDaCopia(inicio: string, vigenteInicio: string | null): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return "Informe a data de início.";
  if (vigenteInicio && inicio <= vigenteInicio)
    return `Esta empresa já tem perfil vigente desde ${vigenteInicio.split("-").reverse().join("/")}: a cópia precisa começar depois dessa data.`;
  return null;
}

// Filtro e ordenação da tabela "Notas conferidas" da auditoria. Módulo puro.

/** Cor da diferença (ICMS calculado menos ICMS cobrado pela SEFAZ). */
export type CorDiferenca = "VERMELHO" | "CINZA" | "VERDE";
export type CampoOrdem =
  | "EXTRATO"
  | "NNF"
  | "VALOR_NF"
  | "ICMS_SEFAZ"
  | "ICMS_CALCULADO"
  | "DIFERENCA"
  | "COR";

export interface FiltroNotas {
  busca: string;
  cor: "TODAS" | CorDiferenca;
  campo: CampoOrdem;
  decrescente: boolean;
}

export const FILTRO_INICIAL: FiltroNotas = {
  busca: "",
  cor: "TODAS",
  campo: "EXTRATO",
  decrescente: false,
};

export interface NotaFiltravel {
  nNF: string;
  cnpjEmitente: string;
  nomeEmitente?: string;
  vNF: number;
  icmsSefaz: number;
  icmsCalculado: number;
  diferenca: number;
}

/** Arredonda para centavos, sem devolver -0: a cor segue o valor que aparece na tela. */
export const emCentavos = (v: number) => Math.round(v * 100) / 100 || 0;

export function corDaDiferenca(diferenca: number): CorDiferenca {
  const d = emCentavos(diferenca);
  return d < 0 ? "VERMELHO" : d > 0 ? "VERDE" : "CINZA";
}

const ORDEM_COR: Record<CorDiferenca, number> = { VERMELHO: 0, CINZA: 1, VERDE: 2 };
const semAcento = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function comparar(a: NotaFiltravel, b: NotaFiltravel, campo: CampoOrdem): number {
  switch (campo) {
    case "NNF":
      return a.nNF.localeCompare(b.nNF, "pt-BR", { numeric: true });
    case "VALOR_NF":
      return a.vNF - b.vNF;
    case "ICMS_SEFAZ":
      return a.icmsSefaz - b.icmsSefaz;
    case "ICMS_CALCULADO":
      return a.icmsCalculado - b.icmsCalculado;
    case "DIFERENCA":
      return emCentavos(a.diferenca) - emCentavos(b.diferenca);
    case "COR":
      return ORDEM_COR[corDaDiferenca(a.diferenca)] - ORDEM_COR[corDaDiferenca(b.diferenca)];
    case "EXTRATO":
      return 0;
  }
}

/** Devolve uma nova lista; a original (usada para salvar e exportar) não muda. */
export function filtrarNotas<T extends NotaFiltravel>(notas: T[], f: FiltroNotas): T[] {
  const termo = semAcento(f.busca.trim());
  // Só trata como número quando a busca não tem letras ("49.450", "11.222.333/0001-81").
  const digitos = /[a-z]/.test(termo) ? "" : termo.replace(/\D/g, "");
  const lista = notas.filter(
    (n) =>
      (f.cor === "TODAS" || corDaDiferenca(n.diferenca) === f.cor) &&
      (!termo ||
        (digitos !== "" && (n.nNF.includes(digitos) || n.cnpjEmitente.includes(digitos))) ||
        semAcento(n.nomeEmitente ?? "").includes(termo)),
  );
  if (f.campo === "EXTRATO") return f.decrescente ? lista.reverse() : lista;
  const sinal = f.decrescente ? -1 : 1;
  return lista.sort((a, b) => sinal * comparar(a, b, f.campo));
}

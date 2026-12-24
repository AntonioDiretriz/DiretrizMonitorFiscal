// MVA do NCM da empresa por origem da mercadoria (montadora ou demais fornecedores) e por
// alíquota interestadual (4%, 7%, 12%). Ex.: autopeças, Protocolo ICMS 41/2008: MVA original
// 36,56% na venda da montadora para a concessionária e 71,78% nos demais casos.
// Módulo puro: sem I/O.

export const ALIQUOTAS_INTERESTADUAIS = [4, 7, 12] as const;
export type AliquotaInterestadual = (typeof ALIQUOTAS_INTERESTADUAIS)[number];
export type MvasPorAliquota = Partial<Record<"4" | "7" | "12", number>>;

/** Gravado em empresa_ncm_calculo.parametros.mva_por_origem. */
export interface MvaPorOrigem {
  demais: MvasPorAliquota;
  /** Ausente: o NCM não diferencia a montadora. */
  montadora?: MvasPorAliquota;
}

/** Fornecedor tratado como montadora, pela raiz do CNPJ (todas as filiais). */
export interface Montadora {
  cnpj_raiz: string;
  nome: string;
}

const positivo = (v: unknown): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

function lerAliquotas(v: unknown): MvasPorAliquota {
  const o = (v ?? {}) as Record<string, unknown>;
  const r: MvasPorAliquota = {};
  for (const a of ALIQUOTAS_INTERESTADUAIS) {
    const n = positivo(o[String(a)]);
    if (n != null) r[String(a) as "4"] = n;
  }
  return r;
}

const vazio = (m: MvasPorAliquota) => Object.keys(m).length === 0;

/**
 * MVAs do vínculo. O formato antigo (parametros.mva, um número só) vale para todas as
 * alíquotas e para qualquer fornecedor, como sempre valeu.
 */
export function lerMvaPorOrigem(
  parametros: Record<string, unknown> | null | undefined,
): MvaPorOrigem | null {
  const p = parametros ?? {};
  const salvo = p.mva_por_origem as { demais?: unknown; montadora?: unknown } | undefined;
  if (salvo && typeof salvo === "object") {
    const demais = lerAliquotas(salvo.demais);
    const montadora = lerAliquotas(salvo.montadora);
    if (vazio(demais) && vazio(montadora)) return null;
    return vazio(montadora) ? { demais } : { demais, montadora };
  }
  const unico = positivo(p.mva);
  return unico != null ? { demais: { "4": unico, "7": unico, "12": unico } } : null;
}

/**
 * MVA ajustada (Convênio ICMS 142/2018, cláusula nona):
 * [(1 + MVA original) × (1 − alíq. interestadual) / (1 − alíq. interna)] − 1, em %.
 */
export function mvaAjustada(
  original: number,
  aliqInterestadual: number,
  aliqInterna: number,
): number {
  const v = ((1 + original / 100) * (1 - aliqInterestadual / 100)) / (1 - aliqInterna / 100) - 1;
  return Math.round(v * 10000) / 100;
}

export function lerMontadoras(flags: Record<string, unknown> | null | undefined): Montadora[] {
  const lista = (flags ?? {}).montadoras;
  if (!Array.isArray(lista)) return [];
  return lista.flatMap((m) => {
    const raiz = String((m as Montadora)?.cnpj_raiz ?? "").replace(/\D/g, "");
    return raiz.length === 8
      ? [{ cnpj_raiz: raiz, nome: String((m as Montadora).nome ?? "") }]
      : [];
  });
}

export function acharMontadora(
  cnpjEmitente: string | null | undefined,
  montadoras: Montadora[],
): Montadora | null {
  const raiz = (cnpjEmitente ?? "").replace(/\D/g, "");
  if (raiz.length !== 14) return null;
  return montadoras.find((m) => m.cnpj_raiz === raiz.slice(0, 8)) ?? null;
}

export type EscolhaMva =
  | { mva: number; origem: "MONTADORA" | "DEMAIS"; detalhe: string }
  | { pendente: string };

const fmt = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 4 });

/**
 * MVA do vínculo para o item: pela origem (montadora cadastrada ou não) e pela alíquota
 * interestadual. null = o vínculo não tem MVA (vale a tabela geral de MVAs). Vínculo com MVA
 * mas sem a alíquota da nota fica pendente, para não calcular com uma MVA de outra alíquota.
 */
export function escolherMvaDoVinculo(
  parametros: Record<string, unknown> | null | undefined,
  aliqInterestadual: number,
  cnpjEmitente: string | null | undefined,
  montadoras: Montadora[],
): EscolhaMva | null {
  const mvas = lerMvaPorOrigem(parametros);
  if (!mvas) return null;
  const chave = String(aliqInterestadual) as "4";
  const montadora = mvas.montadora ? acharMontadora(cnpjEmitente, montadoras) : null;
  if (montadora) {
    const mva = mvas.montadora![chave];
    // Nunca cai na MVA dos demais fornecedores: daria um valor errado sem aviso.
    if (mva == null)
      return {
        pendente: `informe a MVA de montadora para a alíquota interestadual de ${fmt(aliqInterestadual)}% neste NCM`,
      };
    return {
      mva,
      origem: "MONTADORA",
      detalhe: `Fornecedor ${montadora.nome || montadora.cnpj_raiz} cadastrado como montadora; alíquota interestadual ${fmt(aliqInterestadual)}% → MVA ${fmt(mva)}%`,
    };
  }
  const mva = mvas.demais[chave];
  if (mva == null)
    return {
      pendente: `informe a MVA${mvas.montadora ? " dos demais fornecedores" : ""} para a alíquota interestadual de ${fmt(aliqInterestadual)}% neste NCM`,
    };
  return {
    mva,
    origem: "DEMAIS",
    detalhe: `${mvas.montadora ? "Fornecedor que não é montadora" : "MVA do NCM nesta empresa"}; alíquota interestadual ${fmt(aliqInterestadual)}% → MVA ${fmt(mva)}%`,
  };
}

/** Texto curto para a tabela de NCMs. */
export function resumoMvaPorOrigem(parametros: Record<string, unknown> | null | undefined): string {
  const m = lerMvaPorOrigem(parametros);
  if (!m) return "";
  const linha = (v: MvasPorAliquota) =>
    ALIQUOTAS_INTERESTADUAIS.map((a) =>
      v[String(a) as "4"] != null ? fmt(v[String(a) as "4"]!) : "—",
    ).join(" / ");
  return m.montadora
    ? `Demais: ${linha(m.demais)} · Montadora: ${linha(m.montadora)}`
    : linha(m.demais);
}

// Nomes de montadoras de veículos e motos, só para SUGERIR na análise de fornecedores.
const MONTADORAS_CONHECIDAS =
  /\b(HONDA|YAMAHA|VOLKSWAGEN|FIAT|STELLANTIS|GENERAL MOTORS|CHEVROLET|TOYOTA|HYUNDAI|RENAULT|FORD|NISSAN|JEEP|PEUGEOT|CITROEN|MITSUBISHI|MERCEDES[- ]BENZ|BMW|KIA|CAOA|CHERY|SUZUKI|KAWASAKI|DAFRA|SHINERAY|HARLEY[- ]DAVIDSON|TRIUMPH|BYD|GWM|GREAT WALL|AUDI|VOLVO|SCANIA|IVECO|AGRALE|ROYAL ENFIELD|DUCATI|KTM|BAJAJ|HAOJUE|JAC MOTORS)\b/;

export function pareceMontadora(nome: string | null | undefined): boolean {
  const n = (nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  return MONTADORAS_CONHECIDAS.test(n);
}

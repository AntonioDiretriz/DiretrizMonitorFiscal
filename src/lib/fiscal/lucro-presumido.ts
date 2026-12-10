export const CAMPOS_ENTRADA = [
  { key: "rec_mercadorias", label: "Receita de Mercadorias" },
  { key: "rec_monofasico", label: "Receita de Mercadorias Monofásico" },
  { key: "rec_servicos", label: "Receita de Serviços" },
  { key: "rec_exterior", label: "Receita Exterior" },
  { key: "rec_aplicacoes", label: "Receita de Aplicações (Outras)" },
  { key: "ret_ir", label: "Retenção IR" },
  { key: "ret_csll", label: "Retenção CSLL" },
  { key: "perse_ir", label: "PERSE IR (Lei 14.148/2021)" },
  { key: "perse_csll", label: "PERSE CSLL (Lei 14.148/2021)" },
  { key: "pis_deduzir", label: "PIS a Deduzir" },
  { key: "cofins_deduzir", label: "COFINS a Deduzir" },
  { key: "iss_deduzir", label: "ISS a Deduzir" },
] as const;

export type CampoEntrada = (typeof CAMPOS_ENTRADA)[number]["key"];
export type MesEntrada = Record<CampoEntrada, number>;

export const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
export const LIMITE_TRIMESTRE = 1_250_000;
export const LIMITE_ADICIONAL = 60_000;

export function mesVazio(): MesEntrada {
  return Object.fromEntries(CAMPOS_ENTRADA.map((c) => [c.key, 0])) as MesEntrada;
}

/** Tipo de receita criado pelo escritório, com a regra de tributação. Presunções em fração (0,32 = 32%). */
export type TipoReceita = {
  id: string;
  nome: string;
  presuncao_irpj: number;
  presuncao_csll: number;
  incide_pis: boolean;
  incide_cofins: boolean;
  incide_iss: boolean;
  ativo: boolean;
};
/** Valor do mês por tipo (id do tipo → valor). */
export type ReceitasTipo = Record<string, number>;

const igual = (a: number, b: number) => Math.abs(a - b) < 1e-9;
/** Regra de uma receita num mês. Tudo em fração (0,0065 = 0,65%). */
export type Regra = { irpj: number; csll: number; pis: number; cofins: number; iss: number };
/** Regra gravada: vale da competência `inicio` (AAAA-MM) em diante. Sem empresa = padrão de todas. */
export type RegraSalva = {
  id: string; empresa_id: string | null;
  /** Campo da receita fixa (rec_servicos…) ou id do tipo de receita */
  receita: string; inicio: string;
  presuncao_irpj: number; presuncao_csll: number; aliquota_pis: number; aliquota_cofins: number;
  /** Nulo = usa o ISS da empresa */
  aliquota_iss: number | null;
};
export type ConfigLP = {
  ano?: number;
  regras?: RegraSalva[];
  /** +10% na presunção sobre o excedente de R$ 1,25 mi no trimestre (LC 224/2025) */
  majoraIrpj?: boolean;
  majoraCsll?: boolean;
};

export const PIS_PADRAO = 0.0065, COFINS_PADRAO = 0.03;
export const RECEITAS_FIXAS = ["rec_mercadorias", "rec_monofasico", "rec_servicos", "rec_exterior", "rec_aplicacoes"] as const;

export const competencia = (ano: number, mes: number) => `${ano}-${String(mes + 1).padStart(2, "0")}`;

/** Regra de fábrica, usada quando ninguém gravou outra. */
export function regraPadrao(receita: string, tipos: TipoReceita[], iss: number): Regra {
  switch (receita) {
    case "rec_mercadorias": return { irpj: 0.08, csll: 0.12, pis: PIS_PADRAO, cofins: COFINS_PADRAO, iss: 0 };
    case "rec_monofasico": return { irpj: 0.08, csll: 0.12, pis: 0, cofins: 0, iss: 0 };
    case "rec_servicos": return { irpj: 0.32, csll: 0.32, pis: PIS_PADRAO, cofins: COFINS_PADRAO, iss };
    case "rec_exterior": return { irpj: 0.32, csll: 0.32, pis: 0, cofins: 0, iss: 0 };
    case "rec_aplicacoes": return { irpj: 1, csll: 1, pis: 0, cofins: 0, iss: 0 };
  }
  const t = tipos.find((x) => x.id === receita);
  if (!t) return { irpj: 0, csll: 0, pis: 0, cofins: 0, iss: 0 };
  return { irpj: t.presuncao_irpj, csll: t.presuncao_csll, pis: t.incide_pis ? PIS_PADRAO : 0, cofins: t.incide_cofins ? COFINS_PADRAO : 0, iss: t.incide_iss ? iss : 0 };
}

/** Regra em vigor: a da empresa vence a geral; entre as do mesmo nível, a de início mais recente. */
export function regraVigente(receita: string, mes: number, tipos: TipoReceita[], iss: number, cfg: ConfigLP = {}): Regra {
  if (cfg.ano !== undefined && cfg.regras?.length) {
    const comp = competencia(cfg.ano, mes);
    const r = cfg.regras.filter((x) => x.receita === receita && x.inicio <= comp)
      .sort((a, b) => Number(!!b.empresa_id) - Number(!!a.empresa_id) || b.inicio.localeCompare(a.inicio))[0];
    if (r) return { irpj: r.presuncao_irpj, csll: r.presuncao_csll, pis: r.aliquota_pis, cofins: r.aliquota_cofins, iss: r.aliquota_iss ?? iss };
  }
  return regraPadrao(receita, tipos, iss);
}

const pct = (v: number) => (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 4 }) + "%";
export function textoRegra(r: Regra) {
  const itens = [["IRPJ", r.irpj], ["CSLL", r.csll], ["PIS", r.pis], ["COFINS", r.cofins], ["ISS", r.iss]] as const;
  const sem = itens.filter(([, v]) => !v).map(([n]) => n);
  return [...itens.filter(([, v]) => v).map(([n, v]) => `${n} ${pct(v)}`), ...(sem.length ? [`sem ${sem.join(", ")}`] : [])].join(" · ");
}

/** Regras do ano agrupadas: um trecho para cada mudança de regra. */
export function trechosDaRegra(receita: string, tipos: TipoReceita[], iss: number, cfg: ConfigLP): { de: number; ate: number; regra: Regra }[] {
  const out: { de: number; ate: number; regra: Regra }[] = [];
  for (let m = 0; m < 12; m++) {
    const regra = regraVigente(receita, m, tipos, iss, cfg);
    const ult = out[out.length - 1];
    if (ult && textoRegra(ult.regra) === textoRegra(regra)) ult.ate = m; else out.push({ de: m, ate: m, regra });
  }
  return out;
}

/** Onde a receita entra no demonstrativo: serviços, mercadorias, integral na base ou linha própria. */
function grupoDaRegra(r: Regra): "servico" | "comercio" | "integral" | "outro" {
  if (igual(r.irpj, 1) && igual(r.csll, 1)) return "integral";
  if (igual(r.irpj, 0.32) && igual(r.csll, 0.32)) return "servico";
  if (igual(r.irpj, 0.08) && igual(r.csll, 0.12)) return "comercio";
  return "outro";
}

export type ItemReceita = { receita: string; valor: number; regra: Regra };
/** Receitas do mês, cada uma com a regra em vigor. */
export function itensDoMes(m: MesEntrada, mes: number, aliquotaIss: number, tipos: TipoReceita[] = [], extras: ReceitasTipo = {}, cfg: ConfigLP = {}): ItemReceita[] {
  return [...RECEITAS_FIXAS.map((k) => ({ receita: k as string, valor: m[k] || 0 })), ...tipos.map((t) => ({ receita: t.id, valor: extras[t.id] || 0 }))]
    .filter((x) => x.valor)
    .map((x) => ({ ...x, regra: regraVigente(x.receita, mes, tipos, aliquotaIss, cfg) }));
}

/** Resumo legível da regra do tipo. */
export function regraDoTipo(t: Omit<TipoReceita, "id" | "ativo">) {
  const p = (v: number) => (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%";
  const sim = [t.incide_pis && "PIS", t.incide_cofins && "COFINS", t.incide_iss && "ISS"].filter(Boolean);
  const nao = [!t.incide_pis && "PIS", !t.incide_cofins && "COFINS", !t.incide_iss && "ISS"].filter(Boolean);
  return [`IRPJ ${p(t.presuncao_irpj)} · CSLL ${p(t.presuncao_csll)}`, sim.length && `com ${sim.join(", ")}`, nao.length && `sem ${nao.join(", ")}`].filter(Boolean).join(" · ");
}

export interface ResultadoMes {
  totalReceitas: number;
  basePis: number;
  baseCofins: number;
  pis: number;
  cofins: number;
  baseIss: number;
  iss: number;
}

export interface ResultadoTrimestre {
  receitaMercadorias: number;
  receitaServicos: number;
  receitaOutros: number;
  receitaTotal: number;
  ateLimite: number;
  excedente: number;
  excedenteComercio: number;
  excedenteServico: number;
  excedenteOutros: number;
  bcIr32: number;
  bcIr352: number;
  bcIr8: number;
  bcIr88: number;
  bcIrOutros: number;
  outrasReceitas: number;
  baseIr: number;
  irpj15: number;
  baseAdicional: number;
  adicional10: number;
  totalIr: number;
  perseIr: number;
  retencaoIr: number;
  irPagar: number;
  csllMercadorias: number;
  csllServicos: number;
  csllOutros: number;
  baseCsll: number;
  csll9: number;
  perseCsll: number;
  retencaoCsll: number;
  csllPagar: number;
}

const soma = (ms: MesEntrada[], k: CampoEntrada) => ms.reduce((s, m) => s + (m[k] || 0), 0);

export function calcularMes(m: MesEntrada, aliquotaIss: number, tipos: TipoReceita[] = [], extras: ReceitasTipo = {}, cfg: ConfigLP = {}, mes = 0): ResultadoMes {
  const itens = itensDoMes(m, mes, aliquotaIss, tipos, extras, cfg);
  const base = (k: "pis" | "cofins" | "iss") => itens.reduce((s, i) => s + (i.regra[k] ? i.valor : 0), 0);
  const imposto = (k: "pis" | "cofins" | "iss") => itens.reduce((s, i) => s + i.valor * i.regra[k], 0);
  return {
    totalReceitas: itens.reduce((s, i) => s + (grupoDaRegra(i.regra) === "integral" ? 0 : i.valor), 0),
    basePis: base("pis"),
    baseCofins: base("cofins"),
    pis: imposto("pis") - m.pis_deduzir,
    cofins: imposto("cofins") - m.cofins_deduzir,
    baseIss: base("iss"),
    iss: imposto("iss") - m.iss_deduzir,
  };
}

/** `inicio` = índice do primeiro mês do trimestre (0, 3, 6 ou 9). */
export function calcularTrimestre(ms: MesEntrada[], tipos: TipoReceita[] = [], extras: ReceitasTipo[] = [], cfg: ConfigLP = {}, inicio = 0): ResultadoTrimestre {
  const itens = ms.flatMap((m, i) => itensDoMes(m, inicio + i, 0, tipos, extras[i], cfg)).map((i) => ({ ...i, grupo: grupoDaRegra(i.regra) }));
  const somaGrupo = (g: ReturnType<typeof grupoDaRegra>) => itens.reduce((s, i) => s + (i.grupo === g ? i.valor : 0), 0);
  // LC 224/2025: IRPJ desde janeiro/2026 e CSLL (se ligada na empresa) desde abril/2026
  const compet = cfg.ano === undefined ? null : competencia(cfg.ano, inicio);
  const fatorIr = cfg.majoraIrpj !== false && (!compet || compet >= "2026-01") ? 1.1 : 1;
  const fatorCsll = cfg.majoraCsll && compet && compet >= "2026-04" ? 1.1 : 1;

  const receitaMercadorias = somaGrupo("comercio");
  const receitaServicos = somaGrupo("servico");
  const receitaOutros = somaGrupo("outro");
  const receitaTotal = receitaMercadorias + receitaServicos + receitaOutros;
  const ateLimite = Math.min(receitaTotal, LIMITE_TRIMESTRE);
  const excedente = Math.max(receitaTotal - LIMITE_TRIMESTRE, 0);
  const parte = (v: number) => (receitaTotal ? excedente * (v / receitaTotal) : 0);
  const excedenteComercio = parte(receitaMercadorias);
  const excedenteServico = parte(receitaServicos);
  const excedenteOutros = parte(receitaOutros);
  const bcIr32 = (receitaServicos - excedenteServico) * 0.32;
  const bcIr352 = excedenteServico * 0.32 * fatorIr;
  const bcIr8 = (receitaMercadorias - excedenteComercio) * 0.08;
  const bcIr88 = excedenteComercio * 0.08 * fatorIr;
  /** Receita × presunção, com o acréscimo só na parte excedente */
  const presumir = (valor: number, p: number, fator: number) => (valor - parte(valor)) * p + parte(valor) * p * fator;
  const outros = itens.filter((i) => i.grupo === "outro");
  const bcIrOutros = outros.reduce((s, i) => s + presumir(i.valor, i.regra.irpj, fatorIr), 0);
  const outrasReceitas = somaGrupo("integral");
  const baseIr = bcIr32 + bcIr352 + bcIr8 + bcIr88 + bcIrOutros + outrasReceitas;
  const irpj15 = baseIr * 0.15;
  const baseAdicional = Math.max(baseIr - LIMITE_ADICIONAL, 0);
  const adicional10 = baseAdicional * 0.1;
  const totalIr = irpj15 + adicional10;
  const perseIr = soma(ms, "perse_ir");
  const retencaoIr = soma(ms, "ret_ir");
  const csllMercadorias = presumir(receitaMercadorias, 0.12, fatorCsll);
  const csllServicos = presumir(receitaServicos, 0.32, fatorCsll);
  const csllOutros = outros.reduce((s, i) => s + presumir(i.valor, i.regra.csll, fatorCsll), 0);
  const baseCsll = csllMercadorias + csllServicos + csllOutros + outrasReceitas;
  const csll9 = baseCsll * 0.09;
  const perseCsll = soma(ms, "perse_csll");
  const retencaoCsll = soma(ms, "ret_csll");
  return {
    receitaMercadorias, receitaServicos, receitaOutros, receitaTotal, ateLimite, excedente, excedenteComercio,
    excedenteServico, excedenteOutros, bcIr32, bcIr352, bcIr8, bcIr88, bcIrOutros, outrasReceitas, baseIr, irpj15, baseAdicional,
    adicional10, totalIr, perseIr, retencaoIr, irPagar: totalIr - perseIr - retencaoIr,
    csllMercadorias, csllServicos, csllOutros, baseCsll, csll9, perseCsll, retencaoCsll,
    csllPagar: csll9 - perseCsll - retencaoCsll,
  };
}

export function calcularAno(meses: MesEntrada[], aliquotaIss: number, tipos: TipoReceita[] = [], extras: ReceitasTipo[] = [], cfg: ConfigLP = {}) {
  const ms = Array.from({ length: 12 }, (_, i) => meses[i] ?? mesVazio());
  const mensal = ms.map((m, i) => calcularMes(m, aliquotaIss, tipos, extras[i], cfg, i));
  const trimestral = [0, 1, 2, 3].map((t) => calcularTrimestre(ms.slice(t * 3, t * 3 + 3), tipos, extras.slice(t * 3, t * 3 + 3), cfg, t * 3));
  const sumM = (k: keyof ResultadoMes) => mensal.reduce((s, r) => s + r[k], 0);
  const sumT = (k: keyof ResultadoTrimestre) => trimestral.reduce((s, r) => s + r[k], 0);
  const totais = {
    receita: sumM("totalReceitas"),
    irpj: sumT("irPagar"),
    csll: sumT("csllPagar"),
    pis: sumM("pis"),
    cofins: sumM("cofins"),
    iss: sumM("iss"),
  };
  const impostos = totais.irpj + totais.csll + totais.pis + totais.cofins + totais.iss;
  return { mensal, trimestral, totais: { ...totais, impostos, carga: totais.receita ? impostos / totais.receita : 0 } };
}

/** Provisão contábil mês a mês: quanto o IRPJ e a CSLL do trimestre crescem com cada mês. */
export function provisaoMensal(meses: MesEntrada[], tipos: TipoReceita[] = [], extras: ReceitasTipo[] = [], cfg: ConfigLP = {}) {
  const ate = (ini: number, m: number) => calcularTrimestre(meses.slice(ini, m + 1), tipos, extras.slice(ini, m + 1), cfg, ini);
  return Array.from({ length: 12 }, (_, m) => {
    const ini = Math.floor(m / 3) * 3, atual = ate(ini, m), ant = m > ini ? ate(ini, m - 1) : null;
    return { irpj: atual.totalIr - (ant?.totalIr ?? 0), csll: atual.csll9 - (ant?.csll9 ?? 0) };
  });
}

/** Quotas de IRPJ/CSLL: até 3, nenhuma abaixo de R$ 1.000 (Lei 9.430/1996, art. 5º). Vazio = só quota única. */
export function quotas(valor: number): number[] {
  const n = Math.min(3, Math.floor(valor / 1000));
  return n < 2 ? [] : Array.from({ length: n }, () => valor / n);
}

export type Guia = {
  /** Mês de competência (0 = janeiro) */
  mes: number;
  tributo: "IRPJ" | "CSLL" | "PIS" | "COFINS" | "ISS";
  codigo: string;
  /** Data de vencimento (AAAA-MM-DD); ISS depende do município */
  vencimento: string | null;
  valor: number;
};

const iso = (a: number, m: number, d: number) => `${a}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** Último dia útil (seg–sex) do mês; não considera feriados. */
export function ultimoDiaUtil(a: number, m: number) {
  const d = new Date(a, m + 1, 0);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return iso(a, m, d.getDate());
}
/** Dia 25 do mês, antecipado para sexta se cair no fim de semana; não considera feriados. */
function dia25(a: number, m: number) {
  const d = new Date(a, m, 25);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return iso(a, m, d.getDate());
}

/**
 * Guias a recolher no ano: PIS/COFINS (dia 25 do mês seguinte), ISS (municipal)
 * e IRPJ/CSLL em quota única (último dia útil do mês seguinte ao trimestre).
 * Valores negativos (deduções maiores que o imposto) não geram guia.
 */
export function guiasDoAno(r: ReturnType<typeof calcularAno>, ano: number): Guia[] {
  const out: Guia[] = [];
  const prox = (m: number) => (m === 11 ? [ano + 1, 0] : [ano, m + 1]) as [number, number];
  r.mensal.forEach((x, m) => {
    const [a2, m2] = prox(m);
    out.push({ mes: m, tributo: "PIS", codigo: "8109", vencimento: dia25(a2, m2), valor: Math.max(0, x.pis) });
    out.push({ mes: m, tributo: "COFINS", codigo: "2172", vencimento: dia25(a2, m2), valor: Math.max(0, x.cofins) });
    out.push({ mes: m, tributo: "ISS", codigo: "Municipal", vencimento: null, valor: Math.max(0, x.iss) });
    if (m % 3 === 2) {
      const t = r.trimestral[(m - 2) / 3];
      out.push({ mes: m, tributo: "IRPJ", codigo: "2089", vencimento: ultimoDiaUtil(a2, m2), valor: Math.max(0, t.irPagar) });
      out.push({ mes: m, tributo: "CSLL", codigo: "2372", vencimento: ultimoDiaUtil(a2, m2), valor: Math.max(0, t.csllPagar) });
    }
  });
  return out;
}

export const brl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 });
export const num = (v: number) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });


// Linhas do modelo de planilha (Plan1, colunas B..M = Jan..Dez)
const MAPA: Partial<Record<CampoEntrada, number>> = {
  rec_mercadorias: 4,
  rec_monofasico: 5,
  rec_servicos: 6,
  rec_aplicacoes: 8,
  perse_ir: 26,
  ret_ir: 27,
  perse_csll: 38,
  ret_csll: 39,
  pis_deduzir: 48,
  cofins_deduzir: 54,
  iss_deduzir: 60,
};

export async function importarPlanilha(file: File): Promise<{ meses: MesEntrada[]; cliente: string | undefined }> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer());
  const ws = wb.Sheets[wb.SheetNames[0]!]!;
  const val = (r: number, c: number) => {
    const cell = ws[XLSX.utils.encode_cell({ r: r - 1, c })];
    const n = typeof cell?.v === "number" ? cell.v : Number(cell?.v);
    return Number.isFinite(n) ? n : 0;
  };
  const meses = Array.from({ length: 12 }, (_, i) => {
    const m = mesVazio();
    for (const [k, row] of Object.entries(MAPA)) m[k as CampoEntrada] = val(row!, i + 1);
    return m;
  });
  const cliente = ws["B1"]?.v ? String(ws["B1"].v) : undefined;
  return { meses, cliente };
}

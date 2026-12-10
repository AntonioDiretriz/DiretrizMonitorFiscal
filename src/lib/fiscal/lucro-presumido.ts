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
/** Onde o tipo entra no demonstrativo: junto de serviços, de mercadorias, integral na base ou em linha própria. */
function grupoDoTipo(t: TipoReceita): "servico" | "comercio" | "integral" | "outro" {
  if (igual(t.presuncao_irpj, 1) && igual(t.presuncao_csll, 1)) return "integral";
  if (igual(t.presuncao_irpj, 0.32) && igual(t.presuncao_csll, 0.32)) return "servico";
  if (igual(t.presuncao_irpj, 0.08) && igual(t.presuncao_csll, 0.12)) return "comercio";
  return "outro";
}

/** Resumo legível da regra do tipo. */
export function regraDoTipo(t: Omit<TipoReceita, "id" | "ativo">) {
  const p = (v: number) => (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%";
  const sim = [t.incide_pis && "PIS", t.incide_cofins && "COFINS", t.incide_iss && "ISS"].filter(Boolean);
  const nao = [!t.incide_pis && "PIS", !t.incide_cofins && "COFINS", !t.incide_iss && "ISS"].filter(Boolean);
  return [`IRPJ ${p(t.presuncao_irpj)} · CSLL ${p(t.presuncao_csll)}`, sim.length && `com ${sim.join(", ")}`, nao.length && `sem ${nao.join(", ")}`].filter(Boolean).join(" · ");
}

/** Regra das receitas fixas, como aplicada em calcularMes e calcularTrimestre (só para exibir). */
const fixa = (irpj: number, csll: number, pis: boolean, iss: boolean) =>
  regraDoTipo({ nome: "", presuncao_irpj: irpj, presuncao_csll: csll, incide_pis: pis, incide_cofins: pis, incide_iss: iss });
export const REGRAS_FIXAS: Partial<Record<CampoEntrada, string>> = {
  rec_mercadorias: fixa(0.08, 0.12, true, false),
  rec_monofasico: fixa(0.08, 0.12, false, false),
  rec_servicos: fixa(0.32, 0.32, true, true),
  rec_exterior: fixa(0.32, 0.32, false, false),
  rec_aplicacoes: fixa(1, 1, false, false),
};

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

export function calcularMes(m: MesEntrada, aliquotaIss: number, tipos: TipoReceita[] = [], extras: ReceitasTipo = {}): ResultadoMes {
  const somaTipos = (f: (t: TipoReceita) => boolean) => tipos.reduce((s, t) => s + (f(t) ? extras[t.id] || 0 : 0), 0);
  const base = m.rec_mercadorias + m.rec_servicos;
  const basePis = base + somaTipos((t) => t.incide_pis);
  const baseCofins = base + somaTipos((t) => t.incide_cofins);
  const baseIss = m.rec_servicos + somaTipos((t) => t.incide_iss);
  return {
    totalReceitas: m.rec_mercadorias + m.rec_monofasico + m.rec_servicos + m.rec_exterior + somaTipos((t) => grupoDoTipo(t) !== "integral"),
    basePis,
    baseCofins,
    pis: basePis * 0.0065 - m.pis_deduzir,
    cofins: baseCofins * 0.03 - m.cofins_deduzir,
    baseIss,
    iss: baseIss * aliquotaIss - m.iss_deduzir,
  };
}

export function calcularTrimestre(ms: MesEntrada[], tipos: TipoReceita[] = [], extras: ReceitasTipo[] = []): ResultadoTrimestre {
  const porTipo = tipos.map((t) => ({ t, grupo: grupoDoTipo(t), valor: extras.reduce((s, e) => s + (e[t.id] || 0), 0) }));
  const doGrupo = (g: ReturnType<typeof grupoDoTipo>) => porTipo.filter((x) => x.grupo === g);
  const somaGrupo = (g: ReturnType<typeof grupoDoTipo>) => doGrupo(g).reduce((s, x) => s + x.valor, 0);
  // Receita do exterior (exportação de serviços) presume como serviço: 32% IRPJ e CSLL
  const receitaMercadorias = soma(ms, "rec_mercadorias") + soma(ms, "rec_monofasico") + somaGrupo("comercio");
  const receitaServicos = soma(ms, "rec_servicos") + soma(ms, "rec_exterior") + somaGrupo("servico");
  const receitaOutros = somaGrupo("outro");
  const receitaTotal = receitaMercadorias + receitaServicos + receitaOutros;
  const ateLimite = Math.min(receitaTotal, LIMITE_TRIMESTRE);
  const excedente = Math.max(receitaTotal - LIMITE_TRIMESTRE, 0);
  const excedenteComercio = receitaTotal ? excedente * (receitaMercadorias / receitaTotal) : 0;
  const excedenteServico = receitaTotal ? excedente * (receitaServicos / receitaTotal) : 0;
  const excedenteOutros = receitaTotal ? excedente * (receitaOutros / receitaTotal) : 0;
  const bcIr32 = receitaTotal ? (receitaServicos - excedenteServico) * 0.32 : 0;
  const bcIr352 = excedenteServico * 0.352;
  const bcIr8 = receitaTotal ? (receitaMercadorias - excedenteComercio) * 0.08 : 0;
  const bcIr88 = excedenteComercio * 0.088;
  // Demais presunções: mesma regra (10% a mais no percentual sobre a parte excedente)
  const bcIrOutros = doGrupo("outro").reduce((s, { t, valor }) => {
    const exc = receitaTotal ? excedente * (valor / receitaTotal) : 0;
    return s + (valor - exc) * t.presuncao_irpj + exc * t.presuncao_irpj * 1.1;
  }, 0);
  const outrasReceitas = soma(ms, "rec_aplicacoes") + somaGrupo("integral");
  const baseIr = bcIr32 + bcIr352 + bcIr8 + bcIr88 + bcIrOutros + outrasReceitas;
  const irpj15 = baseIr * 0.15;
  const baseAdicional = Math.max(baseIr - LIMITE_ADICIONAL, 0);
  const adicional10 = baseAdicional * 0.1;
  const totalIr = irpj15 + adicional10;
  const perseIr = soma(ms, "perse_ir");
  const retencaoIr = soma(ms, "ret_ir");
  const csllMercadorias = receitaMercadorias * 0.12;
  const csllServicos = receitaServicos * 0.32;
  const csllOutros = doGrupo("outro").reduce((s, { t, valor }) => s + valor * t.presuncao_csll, 0);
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

export function calcularAno(meses: MesEntrada[], aliquotaIss: number, tipos: TipoReceita[] = [], extras: ReceitasTipo[] = []) {
  const ms = Array.from({ length: 12 }, (_, i) => meses[i] ?? mesVazio());
  const mensal = ms.map((m, i) => calcularMes(m, aliquotaIss, tipos, extras[i]));
  const trimestral = [0, 1, 2, 3].map((t) => calcularTrimestre(ms.slice(t * 3, t * 3 + 3), tipos, extras.slice(t * 3, t * 3 + 3)));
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

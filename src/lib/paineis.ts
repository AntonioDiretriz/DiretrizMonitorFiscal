/** Contas do Painel Gerencial (faturamento, financeiro e NCMs). Sem acesso ao banco, para poder testar. */

const r2 = (v: number) => Math.round(v * 100) / 100;

// ───────────── Faturamento dos clientes ─────────────
export type ReceitaMes = { empresa_id: string; ano: number; mes: number; tipo: string; valor: number };

/** Compara o ano com os MESMOS meses do ano anterior (até o último mês lançado de cada empresa). */
export function resumirFaturamento(receitas: ReceitaMes[], ano: number, empresas: { id: string; razao_social: string }[]) {
  const nomes = new Map(empresas.map((e) => [e.id, e.razao_social]));
  const validas = receitas.filter((r) => r.valor !== 0 && nomes.has(r.empresa_id) && (r.ano === ano || r.ano === ano - 1));
  const ultimo = new Map<string, number>();
  for (const r of validas) if (r.ano === ano) ultimo.set(r.empresa_id, Math.max(ultimo.get(r.empresa_id) ?? 0, r.mes));
  const mensal = Array.from({ length: 12 }, (_, m) => ({ mes: m + 1, atual: 0, anterior: 0 }));
  const linhas = new Map<string, { id: string; nome: string; atual: number; anterior: number }>();
  const tipos = new Map<string, number>();
  for (const r of validas) {
    const l = linhas.get(r.empresa_id) ?? { id: r.empresa_id, nome: nomes.get(r.empresa_id)!, atual: 0, anterior: 0 };
    linhas.set(r.empresa_id, l);
    if (r.ano === ano) {
      l.atual += r.valor;
      mensal[r.mes - 1].atual += r.valor;
      tipos.set(r.tipo, (tipos.get(r.tipo) ?? 0) + r.valor);
    } else {
      mensal[r.mes - 1].anterior += r.valor;
      if (r.mes <= (ultimo.get(r.empresa_id) ?? 0)) l.anterior += r.valor;
    }
  }
  const lista = [...linhas.values()].filter((l) => ultimo.has(l.id))
    .map((l) => ({ ...l, atual: r2(l.atual), anterior: r2(l.anterior), variacao: l.anterior ? l.atual / l.anterior - 1 : null }))
    .sort((a, b) => b.atual - a.atual);
  // Só entram na variação total as empresas com dados nos dois anos
  const comparaveis = lista.filter((l) => l.anterior > 0);
  const base = comparaveis.reduce((s, l) => s + l.anterior, 0);
  return {
    linhas: lista, mensal, total: r2(lista.reduce((s, l) => s + l.atual, 0)),
    variacao: base ? comparaveis.reduce((s, l) => s + l.atual, 0) / base - 1 : null,
    tipos: [...tipos].map(([tipo, valor]) => ({ tipo, valor: r2(valor) })).sort((a, b) => b.valor - a.valor),
  };
}

// ───────────── Financeiro do escritório ─────────────
export type Receber = {
  cliente: string; documento: string | null; competencia: string | null; data_vencimento: string;
  valor: number; valor_recebido: number; data_recebimento: string | null; status: string;
};
export type Pagar = { data_vencimento: string; data_pagamento: string | null; valor: number; status: string };

/** Mês (AAAA-MM) do faturamento; sem competência, usa o vencimento. */
export const mesDaConta = (c: Pick<Receber, "competencia" | "data_vencimento">) => {
  const m = c.competencia?.match(/^(\d{2})\/(\d{4})$/);
  return m ? `${m[2]}-${m[1]}` : c.data_vencimento.slice(0, 7);
};
const FAIXAS = [["1 a 30 dias", 30], ["31 a 60 dias", 60], ["61 a 90 dias", 90], ["Mais de 90 dias", Infinity]] as const;

export function resumirFinanceiro(receber: Receber[], pagar: Pagar[], ano: number, hoje: string) {
  const meses = Array.from({ length: 12 }, (_, i) => ({ mes: i + 1, faturado: 0, recebidoDoMes: 0, entrou: 0, saiu: 0 }));
  const idx = (d: string | null) => (d?.startsWith(`${ano}-`) ? Number(d.slice(5, 7)) - 1 : -1);
  const atraso = FAIXAS.map(([faixa]) => ({ faixa: faixa as string, valor: 0, contas: 0 }));
  const devedores = new Map<string, { cliente: string; valor: number; contas: number; dias: number }>();
  let aVencer = 0;
  // Adimplência do ano: das contas do ano que já venceram, quanto foi pago
  let devidoVencido = 0, pagoVencido = 0, contasVencidas = 0, contasPagas = 0;
  // Ticket médio: faturado do ano por cliente por mês
  const clienteMes = new Set<string>(), clientesAno = new Set<string>();
  for (const c of receber) {
    const valor = Number(c.valor), recebido = Number(c.valor_recebido);
    const mesConta = mesDaConta(c);
    const i = idx(mesConta);
    if (i >= 0) {
      meses[i].faturado += valor; meses[i].recebidoDoMes += recebido;
      const k = c.documento || c.cliente.toUpperCase();
      clienteMes.add(`${k}|${mesConta}`);
      clientesAno.add(k);
      if (c.data_vencimento < hoje && valor > 0) {
        devidoVencido += valor;
        pagoVencido += Math.min(recebido, valor);
        contasVencidas++;
        if (c.status === "recebido" || recebido >= valor - 0.005) contasPagas++;
      }
    }
    const e = idx(c.data_recebimento);
    if (e >= 0) meses[e].entrou += recebido;
    const saldo = r2(valor - recebido);
    if (c.status === "recebido" || saldo <= 0) continue;
    if (c.data_vencimento >= hoje) { aVencer += saldo; continue; }
    const dias = Math.round((Date.parse(hoje) - Date.parse(c.data_vencimento)) / 86_400_000);
    const f = atraso[FAIXAS.findIndex(([, ate]) => dias <= ate)];
    f.valor += saldo;
    f.contas++;
    const k = c.documento || c.cliente.toUpperCase();
    const d = devedores.get(k) ?? { cliente: c.cliente, valor: 0, contas: 0, dias: 0 };
    d.valor += saldo;
    d.contas++;
    d.dias = Math.max(d.dias, dias);
    devedores.set(k, d);
  }
  let aPagar = 0, pagarVencido = 0;
  for (const p of pagar) {
    if (p.status === "cancelado") continue;
    if (p.status === "pago") {
      const i = idx(p.data_pagamento ?? p.data_vencimento);
      if (i >= 0) meses[i].saiu += Number(p.valor);
    } else {
      aPagar += Number(p.valor);
      if (p.data_vencimento < hoje) pagarVencido += Number(p.valor);
    }
  }
  return {
    meses: meses.map((m) => ({ mes: m.mes, faturado: r2(m.faturado), recebidoDoMes: r2(m.recebidoDoMes), entrou: r2(m.entrou), saiu: r2(m.saiu) })),
    atraso: atraso.map((a) => ({ ...a, valor: r2(a.valor) })),
    devedores: [...devedores.values()].map((d) => ({ ...d, valor: r2(d.valor) })).sort((a, b) => b.valor - a.valor),
    faturado: r2(meses.reduce((s, m) => s + m.faturado, 0)), recebido: r2(meses.reduce((s, m) => s + m.recebidoDoMes, 0)),
    aVencer: r2(aVencer), vencido: r2(atraso.reduce((s, a) => s + a.valor, 0)),
    aPagar: r2(aPagar), pagarVencido: r2(pagarVencido),
    /** % pago das contas do ano já vencidas (null se nenhuma venceu ainda). */
    adimplencia: devidoVencido > 0 ? r2((pagoVencido / devidoVencido) * 100) : null,
    inadimplencia: devidoVencido > 0 ? r2(100 - (pagoVencido / devidoVencido) * 100) : null,
    emAtrasoAno: r2(devidoVencido - pagoVencido),
    contasVencidas, contasPagas,
    ticketMedio: clienteMes.size ? r2(meses.reduce((s, m) => s + m.faturado, 0) / clienteMes.size) : null,
    clientesAno: clientesAno.size,
  };
}

// ───────────── NCMs ─────────────
export type LinhaNcm = {
  ncm: string; un: string; uf: string; origem: string; cnpj: string; fornecedor: string; descricao: string | null;
  notas: number; qtd: number; produtos: number; custo: number; icms: number;
};
export type Comparar = "uf" | "fornecedor" | "origem";
export type OrigemNcm = { nome: string; qtd: number; custo: number; unitario: number; acima: number; icms: number };
export type GrupoNcm = {
  chave: string; ncm: string; un: string; descricao: string; qtd: number; custo: number; unitario: number;
  origens: OrigemNcm[]; diferenca: number;
};

const nomeOrigem = (l: LinhaNcm, por: Comparar) => {
  if (por === "origem") return l.origem;
  if (por === "fornecedor") return l.fornecedor || "Não informado";
  return l.uf === "EX" ? "Exterior" : l.uf === "?" ? "UF não informada" : l.uf;
};
const somar = (l: LinhaNcm[], c: "qtd" | "custo" | "produtos" | "icms") => l.reduce((s, x) => s + Number(x[c]), 0);
function agrupar<T>(l: T[], chave: (x: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of l) { const k = chave(x), g = m.get(k); if (g) g.push(x); else m.set(k, [x]); }
  return m;
}

/** Agrupa por NCM + unidade (custo por caixa não se compara com custo por peça) e compara as origens. */
export function agruparNcm(linhas: LinhaNcm[], por: Comparar): GrupoNcm[] {
  return [...agrupar(linhas, (l) => `${l.ncm}|${l.un}`)].map(([chave, g]) => {
    const origens: OrigemNcm[] = [...agrupar(g, (l) => (por === "fornecedor" ? l.cnpj || l.fornecedor : nomeOrigem(l, por))).values()].map((l) => {
      const qtd = somar(l, "qtd"), custo = somar(l, "custo"), produtos = somar(l, "produtos");
      return { nome: nomeOrigem(l[0], por), qtd, custo: r2(custo), unitario: qtd ? custo / qtd : 0, acima: 0, icms: produtos ? somar(l, "icms") / produtos : 0 };
    }).sort((a, b) => a.unitario - b.unitario);
    const menor = origens.find((o) => o.unitario > 0)?.unitario ?? 0;
    for (const o of origens) o.acima = menor && o.unitario ? o.unitario / menor - 1 : 0;
    const qtd = somar(g, "qtd"), custo = somar(g, "custo");
    const maior = g.reduce((a, b) => (Number(b.custo) > Number(a.custo) ? b : a));
    return {
      chave, ncm: maior.ncm, un: maior.un, descricao: maior.descricao ?? "", qtd, custo: r2(custo), unitario: qtd ? custo / qtd : 0,
      origens, diferenca: Math.max(0, ...origens.map((o) => o.acima)),
    };
  }).sort((a, b) => b.custo - a.custo);
}

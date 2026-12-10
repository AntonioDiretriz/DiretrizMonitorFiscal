import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { MESES, brl, calcularAno, guiasDoAno, num, provisaoMensal, quotas, type ConfigLP, type MesEntrada, type ReceitasTipo, type ResultadoTrimestre, type TipoReceita } from "./lucro-presumido";

const NAVY: [number, number, number] = [16, 20, 61];
const RED: [number, number, number] = [237, 50, 55];

const textoQuotas = (v: number) => { const q = quotas(v); return q.length ? `${q.length}x ${num(q[0])}` : "quota única"; };

type Dados = { empresa: { razao_social: string; cnpj: string | null }; ano: number; aliquotaIss: number; meses: MesEntrada[]; tipos?: TipoReceita[]; extras?: ReceitasTipo[]; cfg?: ConfigLP };

/** Relatório do cliente (A4) — usa exatamente o mesmo cálculo exibido na tela. */
export function gerarRelatorioApuracao(d: Dados) {
  const r = calcularAno(d.meses, d.aliquotaIss, d.tipos, d.extras, d.cfg);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const M = 14;
  const emitido = new Date().toLocaleDateString("pt-BR");
  const finalY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  const cabecalho = () => {
    const W = doc.internal.pageSize.getWidth(); // a página do demonstrativo é deitada
    doc.setFillColor(...NAVY); doc.rect(0, 0, W, 24, "F");
    doc.setFillColor(...RED); doc.rect(0, 24, W, 1.5, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text("Diretriz Contabilidade", M, 11);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    doc.text(`APURAÇÃO TRIBUTÁRIA · LUCRO PRESUMIDO · ${d.ano}`, M, 18);
    doc.text(`Emitido em ${emitido}`, W - M, 18, { align: "right" });
    doc.setTextColor(30, 30, 30);
  };

  cabecalho();
  let y = 34;
  doc.setFont("helvetica", "bold"); doc.setFontSize(13);
  doc.text(doc.splitTextToSize(d.empresa.razao_social, W - 2 * M), M, y);
  y += 6;
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(100, 100, 100);
  doc.text(`CNPJ: ${d.empresa.cnpj || "Não informado"}   |   ISS: ${(d.aliquotaIss * 100).toLocaleString("pt-BR")}%`, M, y);
  doc.setTextColor(30, 30, 30);
  y += 8;

  // Resumo anual
  const cards: [string, string][] = [
    ["Receita total", brl(r.totais.receita)],
    ["Total de impostos", brl(r.totais.impostos)],
    ["Carga tributária", `${(r.totais.carga * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`],
  ];
  const cw = (W - 2 * M - 8) / 3;
  cards.forEach(([t, v], i) => {
    const x = M + i * (cw + 4);
    if (i === 1) doc.setFillColor(...RED); else doc.setFillColor(245, 246, 250);
    doc.roundedRect(x, y, cw, 18, 2, 2, "F");
    doc.setTextColor(...(i === 1 ? ([255, 255, 255] as [number, number, number]) : ([100, 100, 100] as [number, number, number])));
    doc.setFontSize(8); doc.text(t, x + 4, y + 6);
    doc.setFont("helvetica", "bold"); doc.setFontSize(12);
    doc.setTextColor(...(i === 1 ? ([255, 255, 255] as [number, number, number]) : NAVY));
    doc.text(v, x + 4, y + 14);
    doc.setFont("helvetica", "normal");
  });
  doc.setTextColor(30, 30, 30);
  y += 24;

  autoTable(doc, {
    startY: y,
    head: [["Tributo", "Código DARF", "Total no ano", "% dos impostos"]],
    body: [
      ["IRPJ", "2089", r.totais.irpj], ["CSLL", "2372", r.totais.csll],
      ["PIS", "8109", r.totais.pis], ["COFINS", "2172", r.totais.cofins], ["ISS", "Municipal", r.totais.iss],
    ].map(([n, c, v]) => [n as string, c as string, brl(v as number), r.totais.impostos ? `${(((v as number) / r.totais.impostos) * 100).toFixed(1).replace(".", ",")}%` : "—"]),
    foot: [["Total", "", brl(r.totais.impostos), "100%"]],
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 2 },
    headStyles: { fillColor: NAVY }, footStyles: { fillColor: [245, 246, 250], textColor: NAVY, fontStyle: "bold" },
    didParseCell: (h) => { if (h.section !== "body" && h.column.index >= 2) h.cell.styles.halign = "right"; },
    columnStyles: { 2: { halign: "right" }, 3: { halign: "right" } },
    margin: { left: M, right: M },
  });

  demonstrativoMensal(doc, d, r, cabecalho);

  // Demonstrativo trimestral
  const temOutros = r.trimestral.some((t) => t.receitaOutros);
  const outros = (l: [string, keyof ResultadoTrimestre]) => (temOutros ? [l] : []);
  const linhasTri: [string, keyof ResultadoTrimestre, boolean?][] = [
    ["Receita acumulada - Mercadorias", "receitaMercadorias"], ["Receita acumulada - Serviços", "receitaServicos"], ...outros(["Receita acumulada - Outras", "receitaOutros"]),
    ["Total receitas no trimestre", "receitaTotal", true], ["Excedente R$ 1.250.000,00", "excedente"],
    ["BC IR 32% - Serviços", "bcIr32"], ["BC IR 35,2% - Serviços", "bcIr352"], ["BC IR 8% - Comércio", "bcIr8"], ["BC IR 8,8% - Comércio", "bcIr88"], ...outros(["BC IR - Outras presunções", "bcIrOutros"]),
    ["Outras receitas", "outrasReceitas"], ["Base de cálculo presumida do IR", "baseIr", true],
    ["IRPJ 15%", "irpj15"], ["Adicional IR 10%", "adicional10"], ["Total IR", "totalIr"], ["PERSE IR", "perseIr"], ["Retenção IR", "retencaoIr"],
    ["IRPJ a pagar · DARF 2089", "irPagar", true],
    ["Presunção CSLL - Mercadorias", "csllMercadorias"], ["Presunção CSLL - Serviços", "csllServicos"], ...outros(["Presunção CSLL - Outras", "csllOutros"]),
    ["Base de cálculo presumida da CSLL", "baseCsll", true], ["CSLL 9%", "csll9"], ["PERSE CSLL", "perseCsll"], ["Retenção CSLL", "retencaoCsll"],
    ["CSLL a pagar · DARF 2372", "csllPagar", true],
  ];
  doc.addPage("a4", "portrait"); cabecalho();
  doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(...NAVY);
  doc.text("IRPJ e CSLL · apuração trimestral", M, 34);
  autoTable(doc, {
    startY: 38,
    head: [["Demonstrativo", "1º tri", "2º tri", "3º tri", "4º tri", "Total"]],
    body: linhasTri.map(([l, k]) => [l, ...r.trimestral.map((t) => num(t[k])), num(r.trimestral.reduce((s, t) => s + t[k], 0))]),
    theme: "striped",
    styles: { fontSize: 8, cellPadding: 1.6 },
    headStyles: { fillColor: NAVY },
    columnStyles: { 0: { cellWidth: 62 }, 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" } },
    didParseCell: (h) => { if (h.section === "body" && linhasTri[h.row.index]?.[2]) h.cell.styles.fontStyle = "bold"; },
    margin: { left: M, right: M },
  });
  autoTable(doc, {
    startY: finalY() + 3,
    body: [
      ["IR em quotas (cada)", ...r.trimestral.map((t) => textoQuotas(t.irPagar)), ""],
      ["CSLL em quotas (cada)", ...r.trimestral.map((t) => textoQuotas(t.csllPagar)), ""],
    ],
    theme: "plain", styles: { fontSize: 8, cellPadding: 1.6, textColor: [90, 90, 90] },
    columnStyles: { 0: { cellWidth: 62 }, 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } },
    margin: { left: M, right: M },
  });

  // Demonstrativo mensal (dividido em dois semestres para caber no A4)
  doc.addPage("a4", "portrait"); cabecalho();
  doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(...NAVY);
  doc.text("Receitas, PIS, COFINS e ISS · mensal", M, 34);
  let yy = 38;
  for (const [ini, fim] of [[0, 6], [6, 12]]) {
    const idx = Array.from({ length: fim - ini }, (_, i) => ini + i);
    const linhas: [string, (i: number) => number, boolean?][] = [
      ["Mercadorias", (i) => d.meses[i]?.rec_mercadorias ?? 0], ["Monofásico", (i) => d.meses[i]?.rec_monofasico ?? 0],
      ["Serviços", (i) => d.meses[i]?.rec_servicos ?? 0], ["Receita Exterior", (i) => d.meses[i]?.rec_exterior ?? 0],
      ...(d.tipos ?? []).map((t): [string, (i: number) => number] => [t.nome, (i) => d.extras?.[i]?.[t.id] ?? 0]),
      ["Total receitas", (i) => r.mensal[i].totalReceitas, true],
      ["PIS · DARF 8109", (i) => r.mensal[i].pis, true], ["COFINS · DARF 2172", (i) => r.mensal[i].cofins, true],
      ["ISS", (i) => r.mensal[i].iss, true],
    ];
    autoTable(doc, {
      startY: yy,
      head: [["", ...idx.map((i) => MESES[i]), ini === 6 ? "Total ano" : ""]],
      body: linhas.map(([l, f]) => [l, ...idx.map((i) => num(f(i))), ini === 6 ? num(MESES.reduce((s, _, i) => s + f(i), 0)) : ""]),
      theme: "striped",
      styles: { fontSize: 7.5, cellPadding: 1.4 },
      headStyles: { fillColor: NAVY },
      columnStyles: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, i === 0 ? { cellWidth: 36 } : { halign: "right" as const }])),
      didParseCell: (h) => { if (h.section === "body" && linhas[h.row.index]?.[2]) h.cell.styles.fontStyle = "bold"; },
      margin: { left: M, right: M },
    });
    yy = finalY() + 6;
  }
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110, 110, 110);
  doc.text(doc.splitTextToSize("Meses sem valores aparecem como zero; isso não indica que foram conferidos ou encerrados. Relatório gerado com os lançamentos e as regras de cálculo do sistema na data de emissão.", W - 2 * M), M, yy);

  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    const rodape = doc.internal.pageSize.getHeight() - 7;
    doc.setFontSize(8); doc.setTextColor(130, 130, 130);
    doc.text(`Diretriz Contabilidade · Lucro Presumido ${d.ano}`, M, rodape);
    doc.text(`Página ${p} de ${total}`, doc.internal.pageSize.getWidth() - M, rodape, { align: "right" });
  }
  return doc;
}

type Linha = { l: string; v: (m: number) => number | string | null; tipo?: "mes" | "tri" | "darf" | "secao" | "fraca"; forte?: boolean };

/** Demonstrativo numa página só, no modelo da planilha do escritório: meses lado a lado e trimestre no último mês. */
function demonstrativoMensal(doc: jsPDF, d: Dados, r: ReturnType<typeof calcularAno>, cabecalho: () => void) {
  doc.addPage("a4", "landscape"); cabecalho();
  const M = 10;
  const mes = (f: (m: number) => number) => f;
  const tri = (k: keyof ResultadoTrimestre | ((t: ResultadoTrimestre) => number)) => (m: number) => (m % 3 === 2 ? (typeof k === "function" ? k(r.trimestral[(m - 2) / 3]) : r.trimestral[(m - 2) / 3][k]) : null);
  const tem = (f: (m: number) => number | string | null) => MESES.some((_, m) => Math.abs(Number(f(m)) || 0) > 0.004);
  const entrada = (k: keyof MesEntrada) => mes((m) => d.meses[m]?.[k] ?? 0);
  const prov = provisaoMensal(d.meses, d.tipos, d.extras, d.cfg);
  const guias = guiasDoAno(r, d.ano);
  const venc = (t: string) => (m: number) => { const g = guias.find((x) => x.mes === m && x.tributo === t); return g && g.valor > 0.004 && g.vencimento ? g.vencimento.slice(5).split("-").reverse().join("/") + (g.vencimento.startsWith(String(d.ano)) ? "" : `/${g.vencimento.slice(2, 4)}`) : ""; };
  const quota = (k: "irPagar" | "csllPagar", n: number) => tri((t) => quotas(t[k])[n] ?? 0);
  const secao = (l: string): Linha => ({ l, v: () => null, tipo: "secao" });
  const opcional = (x: Linha): Linha[] => (tem(x.v) ? [x] : []);

  const linhas: Linha[] = [
    secao("RECEITAS"),
    { l: "Receita de Mercadorias", v: entrada("rec_mercadorias") },
    ...opcional({ l: "Receita de Mercadorias Monofásico", v: entrada("rec_monofasico") }),
    { l: "Receita de Serviços", v: entrada("rec_servicos") },
    ...opcional({ l: "Receita Exterior", v: entrada("rec_exterior") }),
    ...(d.tipos ?? []).flatMap((t) => opcional({ l: t.nome, v: (m) => d.extras?.[m]?.[t.id] ?? 0 })),
    { l: "Total Receitas Vendas", v: (m) => r.mensal[m].totalReceitas, forte: true },
    { l: "Outras Receitas (aplicações)", v: entrada("rec_aplicacoes") },
    secao("IRPJ"),
    { l: "Receita Acumulada no Trimestre - Mercadorias", v: tri("receitaMercadorias"), tipo: "tri" },
    { l: "Receita Acumulada no Trimestre - Serviços", v: tri("receitaServicos"), tipo: "tri" },
    ...opcional({ l: "Receita Acumulada no Trimestre - Outras", v: tri("receitaOutros"), tipo: "tri" }),
    { l: "Total Receitas Acumuladas no Trimestre", v: tri("receitaTotal"), tipo: "tri", forte: true },
    ...opcional({ l: "Excedente de R$ 1.250.000,00", v: tri("excedente"), tipo: "tri" }),
    { l: "Lucro Presumido para IR - Mercadorias", v: tri((t) => t.bcIr8 + t.bcIr88), tipo: "tri" },
    { l: "Lucro Presumido para IR - Serviços", v: tri((t) => t.bcIr32 + t.bcIr352), tipo: "tri" },
    ...opcional({ l: "Lucro Presumido para IR - Outras presunções", v: tri("bcIrOutros"), tipo: "tri" }),
    { l: "Outras Receitas", v: tri("outrasReceitas"), tipo: "tri" },
    { l: "Base de Cálculo Presumida do IR", v: tri("baseIr"), tipo: "tri", forte: true },
    { l: "IRPJ 15%", v: tri("irpj15"), tipo: "tri" },
    { l: "Base de Cálculo Adicional IR 10%", v: tri("baseAdicional"), tipo: "tri" },
    { l: "Adicional IR 10%", v: tri("adicional10"), tipo: "tri" },
    { l: "Total IR a provisionar", v: tri("totalIr"), tipo: "tri", forte: true },
    ...opcional({ l: "PERSE Lei 14.148/2021", v: tri("perseIr"), tipo: "tri" }),
    { l: "IRRF a Deduzir", v: tri("retencaoIr"), tipo: "tri" },
    { l: "Provisão IRPJ", v: (m) => prov[m].irpj },
    { l: "IR a pagar (Quota Única) DARF 2089", v: tri((t) => Math.max(0, t.irPagar)), tipo: "darf" },
    { l: "Vencimento", v: venc("IRPJ"), tipo: "fraca" },
    ...[0, 1, 2].flatMap((n) => opcional({ l: `ou ${n + 1}ª Quota`, v: quota("irPagar", n), tipo: "tri" })),
    secao("CSLL"),
    { l: "Lucro Presumido para CSLL - Mercadorias", v: tri("csllMercadorias"), tipo: "tri" },
    { l: "Lucro Presumido para CSLL - Serviços", v: tri("csllServicos"), tipo: "tri" },
    ...opcional({ l: "Lucro Presumido para CSLL - Outras presunções", v: tri("csllOutros"), tipo: "tri" }),
    { l: "Outras Receitas", v: tri("outrasReceitas"), tipo: "tri" },
    { l: "Base de Cálculo Presumida da CSLL", v: tri("baseCsll"), tipo: "tri", forte: true },
    { l: "CSLL 9%", v: tri("csll9"), tipo: "tri" },
    ...opcional({ l: "PERSE Lei 14.148/2021", v: tri("perseCsll"), tipo: "tri" }),
    { l: "CSLL a Deduzir", v: tri("retencaoCsll"), tipo: "tri" },
    { l: "Provisão CSLL", v: (m) => prov[m].csll },
    { l: "CSLL a pagar (Quota Única) DARF 2372", v: tri((t) => Math.max(0, t.csllPagar)), tipo: "darf" },
    { l: "Vencimento", v: venc("CSLL"), tipo: "fraca" },
    ...[0, 1, 2].flatMap((n) => opcional({ l: `ou ${n + 1}ª Quota`, v: quota("csllPagar", n), tipo: "tri" })),
    secao("PIS E COFINS"),
    { l: "Base de Cálculo PIS", v: (m) => r.mensal[m].basePis },
    ...opcional({ l: "PIS a Deduzir", v: entrada("pis_deduzir") }),
    { l: "PIS - DARF 8109", v: (m) => Math.max(0, r.mensal[m].pis), tipo: "darf" },
    { l: "Base de Cálculo COFINS", v: (m) => r.mensal[m].baseCofins },
    ...opcional({ l: "COFINS a Deduzir", v: entrada("cofins_deduzir") }),
    { l: "COFINS - DARF 2172", v: (m) => Math.max(0, r.mensal[m].cofins), tipo: "darf" },
    { l: "Vencimento PIS e COFINS", v: (m) => venc("PIS")(m) || venc("COFINS")(m), tipo: "fraca" },
    ...(tem((m) => r.mensal[m].baseIss) ? [
      secao("ISS"),
      { l: "Base de Cálculo ISS", v: (m: number) => r.mensal[m].baseIss },
      ...opcional({ l: "ISS a Deduzir", v: entrada("iss_deduzir") }),
      { l: "ISS a pagar (vencimento conforme município)", v: (m: number) => Math.max(0, r.mensal[m].iss), tipo: "darf" as const },
    ] : []),
  ];
  // A altura da linha se ajusta para caber sempre em uma página
  const topo = 36, altura = (doc.internal.pageSize.getHeight() - topo - 13) / (linhas.length + 1);
  const fonte = Math.min(7, altura * 1.75);
  doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(...NAVY);
  doc.text(`${d.empresa.razao_social} · demonstrativo ${d.ano}`, M, 32, { maxWidth: doc.internal.pageSize.getWidth() - 2 * M });
  const fmt = (v: number | string | null) => (v === null ? "" : typeof v === "string" ? v : Math.abs(v) < 0.005 ? "-" : num(v));
  autoTable(doc, {
    startY: topo,
    head: [["Valores em R$", ...MESES.map((m) => `${m.toLowerCase()}/${String(d.ano).slice(2)}`)]],
    body: linhas.map((x) => [x.l, ...MESES.map((_, m) => fmt(x.v(m)))]),
    theme: "grid",
    styles: { fontSize: fonte, cellPadding: { top: 0, bottom: 0, left: 0.8, right: 0.8 }, minCellHeight: altura, valign: "middle", overflow: "hidden", lineWidth: 0.1, lineColor: [205, 208, 218], textColor: [30, 30, 30] },
    headStyles: { fillColor: NAVY, textColor: 255, halign: "right" },
    columnStyles: { 0: { cellWidth: 61, halign: "left" }, ...Object.fromEntries(MESES.map((_, i) => [i + 1, { halign: "right" as const, cellWidth: (doc.internal.pageSize.getWidth() - 2 * M - 61) / 12 }])) },
    didParseCell: (h) => {
      if (h.section === "head") { if (h.column.index === 0) h.cell.styles.halign = "left"; return; }
      const x = linhas[h.row.index], s = h.cell.styles;
      if (x.forte || x.tipo === "darf" || x.tipo === "secao") s.fontStyle = "bold";
      if (x.tipo === "secao") { s.fillColor = [232, 234, 242]; s.textColor = RED; }
      else if (x.tipo === "fraca") s.textColor = [110, 110, 110];
      // Meses do meio do trimestre não têm valor: ficam sombreados, como na planilha
      const vazia = h.column.index > 0 && x.v(h.column.index - 1) === null;
      if (x.tipo === "darf") { s.fillColor = NAVY; s.textColor = 255; }
      else if (x.tipo === "tri" && vazia) s.fillColor = [240, 241, 245];
    },
    margin: { left: M, right: M, bottom: 8 },
  });
}

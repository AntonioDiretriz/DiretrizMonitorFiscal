import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { MESES, brl, num } from "./lucro-presumido";
import { LINHAS_LR, calcularLucroReal, guiasLR, posicaoLR, type MesLR, type SaldosLR } from "./lucro-real";

const NAVY: [number, number, number] = [16, 20, 61];
const RED: [number, number, number] = [237, 50, 55];
const CINZA: [number, number, number] = [245, 246, 250];

/** Relatório do Lucro Real (A4 paisagem), com o mesmo cálculo exibido na tela. */
export function gerarRelatorioLR(d: { empresa: { razao_social: string; cnpj: string | null }; ano: number; meses: MesLR[]; saldos: SaldosLR }) {
  const r = calcularLucroReal(d.meses, d.saldos);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 12;
  const cabecalho = () => {
    doc.setFillColor(...NAVY); doc.rect(0, 0, W, 22, "F");
    doc.setFillColor(...RED); doc.rect(0, 22, W, 1.5, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text("Diretriz Contabilidade", M, 10);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    doc.text(`APURAÇÃO TRIBUTÁRIA · LUCRO REAL POR ESTIMATIVA · ${d.ano}`, M, 17);
    doc.text(`Emitido em ${new Date().toLocaleDateString("pt-BR")}`, W - M, 17, { align: "right" });
    doc.setTextColor(30, 30, 30);
  };
  cabecalho();
  doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text(d.empresa.razao_social, M, 32, { maxWidth: W - 2 * M });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(100, 100, 100);
  doc.text(`CNPJ: ${d.empresa.cnpj || "Não informado"}`, M, 38);

  const p = posicaoLR(r);
  autoTable(doc, {
    startY: 43,
    head: [[`Posição acumulada${r.length ? ` até ${MESES[r.length - 1]}/${d.ano}` : ""}`, "Devido", "Estimativas do ano", "Retido na fonte", "Saldo"]],
    body: ([["IRPJ", p.irpj], ["CSLL", p.csll]] as const).map(([n, x]) => [n, brl(x.devido), brl(x.estimativas), brl(x.retido), `${brl(Math.abs(x.saldo))}${x.saldo < -0.005 ? " a recuperar" : ""}`]),
    theme: "grid", styles: { fontSize: 9, cellPadding: 2 }, headStyles: { fillColor: NAVY },
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } }, margin: { left: M, right: M },
  });
  autoTable(doc, {
    startY: (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6,
    head: [["Competência", "Tributo", "Código", "Vencimento", "Valor do mês", "Quitado", "Em aberto"]],
    body: guiasLR(r, d.ano).map((g) => [`${MESES[g.mes]}/${d.ano}`, g.tributo, g.codigo, g.vencimento.split("-").reverse().join("/"), g.valor ? brl(g.valor) : "Suspenso", brl(g.quitado), brl(g.aberto)]),
    theme: "striped", styles: { fontSize: 8, cellPadding: 1.5 }, headStyles: { fillColor: NAVY },
    columnStyles: { 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } }, margin: { left: M, right: M, top: 30 },
    willDrawPage: (h) => { if (h.pageNumber > 1) cabecalho(); },
  });

  doc.addPage(); cabecalho();
  const linhas = LINHAS_LR.flatMap((l) => [...(l.grupo ? [{ grupo: l.grupo }] : []), l]);
  autoTable(doc, {
    startY: 28,
    head: [["Demonstrativo (R$)", ...r.map((_, i) => MESES[i])]],
    body: linhas.map((l) => ("k" in l ? [l.label, ...r.map((x) => num(x[l.k]))] : [{ content: l.grupo, colSpan: r.length + 1, styles: { fillColor: CINZA, textColor: RED, fontStyle: "bold" as const } }])),
    theme: "grid", styles: { fontSize: 6.3, cellPadding: 1.1 }, headStyles: { fillColor: NAVY, halign: "right" },
    columnStyles: { 0: { cellWidth: 52, halign: "left" }, ...Object.fromEntries(r.map((_, i) => [i + 1, { halign: "right" as const }])) },
    didParseCell: (h) => {
      if (h.section === "head" && h.column.index === 0) h.cell.styles.halign = "left";
      const l = linhas[h.row.index];
      if (h.section === "body" && l && "forte" in l && l.forte) h.cell.styles.fontStyle = "bold";
    },
    margin: { left: M, right: M, top: 28 },
  });
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(130, 130, 130);
    doc.text(`Diretriz Contabilidade · Lucro Real ${d.ano}`, M, H - 6);
    doc.text(`Página ${i} de ${total}`, W - M, H - 6, { align: "right" });
  }
  return doc;
}

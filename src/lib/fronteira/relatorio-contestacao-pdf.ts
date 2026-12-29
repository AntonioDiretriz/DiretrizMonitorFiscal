import type { PDFFont, PDFImage, PDFPage, RGB } from "pdf-lib";
import { formatBRL, formatCNPJ, formatDateShort, formatIE } from "./format";
import { FONTE_REGRAS, MINIMO_CONTESTAR, type RelatorioContestacao } from "./contestacao";
import type { InsightsNcm, ItensGuardados, LinhaNcm } from "./insights-ncm";

/** Nota da auditoria para as páginas de análise (resumo, NCMs e conferência). */
export interface NotaAnalise {
  nNF: string;
  nomeEmitente?: string | null;
  vNF: number;
  icmsSefaz: number;
  icmsCalculado: number;
  icmsXmlEditado?: number | null;
  itens?: ItensGuardados | null;
}

/** Com a análise, o relatório abre com o resumo da auditoria e traz os NCMs e a conferência de todas as notas. */
export interface AnaliseRelatorio {
  notas: NotaAnalise[];
  ncms: InsightsNcm | null;
}

const formatNcm = (ncm: string) => {
  const d = (ncm ?? "").replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : ncm;
};

// Relatório de contestação do ICMS Fronteira no visual da Diretriz (DIZ):
// faixa azul-marinho com o logo branco, títulos em azul, destaques em vermelho.

export interface MetaContestacao {
  razaoSocial: string;
  /** Nome curto para o topo (ex.: "DISNOVE MATRIZ"); sem ele, usa a razão social. */
  nomeCurto?: string | null;
  cnpj?: string | null;
  inscricaoEstadual?: string | null;
  /** "MM/AAAA" */
  periodoFiscal: string;
  numeroExtrato?: string | null;
  /** Prazo de pagamento do extrato (AAAA-MM-DD ou DD/MM/AAAA). */
  dataVencimento?: string | null;
}

const MESES = ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];
const RETRATO = { w: 595.28, h: 841.89 };
const PAISAGEM = { w: 841.89, h: 595.28 };
const M = 40;
const FAIXA = 66;
const RODAPE = 46;

const brl = (n: number) => formatBRL(n).replace(/^R\$\s?/, "");
const pct = (p: number) => `${(p * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

function prazoDe(v?: string | null) {
  if (!v) return null;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(v)) return v;
  // AAAA-MM-DD lido como data, sem fuso (new Date() voltaria um dia no Brasil)
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = formatDateShort(v);
  return d && d !== "—" ? d : v;
}

export async function gerarContestacaoPDF(r: RelatorioContestacao, meta: MetaContestacao, logoBrancoPng: Uint8Array, analise?: AnaliseRelatorio | null): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${analise ? "Relatório" : "Contestação"} ICMS Fronteira ${meta.periodoFiscal} - ${meta.razaoSocial}`);
  pdf.setAuthor("Diretriz Contabilidade e Consultoria");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo: PDFImage = await pdf.embedPng(logoBrancoPng);

  const C = {
    navy: rgb(0x0e / 255, 0x17 / 255, 0x3b / 255),
    vermelho: rgb(0xee / 255, 0x34 / 255, 0x3b / 255),
    texto: rgb(0.11, 0.13, 0.22),
    suave: rgb(0.36, 0.39, 0.47),
    fundo: rgb(0.945, 0.949, 0.965),
    linha: rgb(0.86, 0.87, 0.9),
    branco: rgb(1, 1, 1),
    amarelo: rgb(1, 0.95, 0.75),
    azulClaro: rgb(0.75, 0.79, 0.9),
  };

  // Fontes padrão do PDF só cobrem WinAnsi: emojis somem, o resto fora vira "?"
  const suportados = new Set(normal.getCharacterSet());
  const limpar = (s: string) => Array.from(s.normalize("NFC").replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/[\u2212\u2013\u2014]/g, "-").replace(/\s+/g, " ").replace(/\s+([),.;:])/g, "$1").trim())
    .map((c) => (suportados.has(c.codePointAt(0)!) ? c : "?")).join("");

  const quebrar = (texto: string, f: PDFFont, t: number, largura: number) => {
    const linhas: string[] = [];
    let atual = "";
    for (const p of limpar(texto).split(" ")) {
      const tentativa = atual ? `${atual} ${p}` : p;
      if (f.widthOfTextAtSize(tentativa, t) <= largura) { atual = tentativa; continue; }
      if (atual) linhas.push(atual);
      atual = p;
      while (f.widthOfTextAtSize(atual, t) > largura && atual.length > 1) {
        let k = atual.length - 1;
        while (k > 1 && f.widthOfTextAtSize(atual.slice(0, k), t) > largura) k--;
        linhas.push(atual.slice(0, k)); atual = atual.slice(k);
      }
    }
    if (atual) linhas.push(atual);
    return linhas.length ? linhas : [""];
  };

  const empresa = limpar((meta.nomeCurto || meta.razaoSocial).toUpperCase());
  const [mm, aaaa] = meta.periodoFiscal.split("/");
  const mesAno = `${MESES[Number(mm) - 1] ?? mm}/${aaaa ?? ""}`;
  const prazo = prazoDe(meta.dataVencimento);
  const paginas: PDFPage[] = [];

  // ── Moldura: faixa com logo e rodapé ──
  function novaPagina(tam: { w: number; h: number }) {
    const p = pdf.addPage([tam.w, tam.h]);
    paginas.push(p);
    p.drawRectangle({ x: 0, y: tam.h - FAIXA, width: tam.w, height: FAIXA, color: C.navy });
    p.drawRectangle({ x: 0, y: tam.h - FAIXA - 3, width: tam.w, height: 3, color: C.vermelho });
    const alt = 26, larg = (logo.width / logo.height) * alt;
    p.drawImage(logo, { x: M, y: tam.h - FAIXA / 2 - alt / 2, width: larg, height: alt });
    p.drawText("CONTABILIDADE", { x: M + larg + 8, y: tam.h - FAIXA / 2 + 1.5, size: 5.6, font: normal, color: C.branco });
    p.drawText("E CONSULTORIA", { x: M + larg + 8, y: tam.h - FAIXA / 2 - 6, size: 5.6, font: normal, color: C.branco });
    const direita = (t: string, y: number, f: PDFFont, s: number) => p.drawText(t, { x: tam.w - M - f.widthOfTextAtSize(t, s), y, size: s, font: f, color: C.branco });
    direita("DIZ | INTELIGÊNCIA TRIBUTÁRIA", tam.h - 22, negrito, 7.5);
    direita(limpar(`${empresa} | ${mesAno}`), tam.h - 36, negrito, 9.5);
    direita("ICMS FRONTEIRA • PERNAMBUCO", tam.h - 50, normal, 7.5);
    p.drawRectangle({ x: M, y: 30, width: 22, height: 2, color: C.vermelho });
    p.drawLine({ start: { x: M + 22, y: 31 }, end: { x: tam.w - M, y: 31 }, thickness: 0.5, color: C.linha });
    p.drawText(`Diretriz Contabilidade e Consultoria  |  ${analise ? "Relatório" : "Contestação"} ICMS Fronteira`, { x: M, y: 17, size: 7, font: normal, color: C.suave });
    return p;
  }

  let pag = novaPagina(RETRATO);
  let y = RETRATO.h - FAIXA - 34;
  const larguraUtil = () => pag.getWidth() - M * 2;
  const garantir = (altura: number) => {
    if (y - altura >= RODAPE + 6) return;
    pag = novaPagina(RETRATO);
    y = RETRATO.h - FAIXA - 30;
  };
  const texto = (t: string, x: number, yy: number, s: number, f: PDFFont = normal, cor: RGB = C.texto) =>
    pag.drawText(limpar(t), { x, y: yy, size: s, font: f, color: cor });
  const textoDir = (t: string, xDir: number, yy: number, s: number, f: PDFFont = normal, cor: RGB = C.texto) => {
    const l = limpar(t);
    pag.drawText(l, { x: xDir - f.widthOfTextAtSize(l, s), y: yy, size: s, font: f, color: cor });
  };
  const titulo = (t: string) => { garantir(40); texto(t, M, y, 12.5, negrito, C.navy); y -= 16; };

  // ══ Páginas de análise (visual do modelo DIZ): resumo, NCMs e conferência das notas ══
  const navyMedio = rgb(0x43 / 255, 0x4a / 255, 0x7a / 255);
  const vermelhoTexto = rgb(0xc0 / 255, 0x26 / 255, 0x2d / 255);
  const notasA = analise?.notas ?? [];
  const dizDa = (n: NotaAnalise) => n.icmsXmlEditado ?? n.icmsCalculado;
  const excessoDa = (n: NotaAnalise) => n.icmsSefaz - dizDa(n);
  const pct2 = (p: number) => `${(p * 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  const barra = (x: number, yy: number, w: number, h: number, cor: RGB) => {
    if (w <= 0) return;
    const r = Math.min(h / 2, w / 2);
    pag.drawRectangle({ x: x + r, y: yy, width: Math.max(0, w - 2 * r), height: h, color: cor });
    pag.drawCircle({ x: x + r, y: yy + h / 2, size: r, color: cor });
    pag.drawCircle({ x: x + w - r, y: yy + h / 2, size: r, color: cor });
  };
  const paragrafo = (t: string, s: number, f: PDFFont = normal, cor: RGB = C.suave, largura = larguraUtil()) => {
    const linhas = quebrar(t, f, s, largura);
    garantir(linhas.length * (s + 3) + 4);
    linhas.forEach((l, k) => texto(l, M, y - k * (s + 3), s, f, cor));
    y -= linhas.length * (s + 3) + 6;
  };
  const cabecalhoPagina = (t: string, sub?: string) => {
    texto(t, M, y, 22, negrito, C.navy);
    y -= 17;
    if (sub) paragrafo(sub, 9, normal, C.suave);
    y -= 8;
  };
  const rotuloTratamento = (l: LinhaNcm) =>
    l.tratamento === "SEM_COBRANCA" ? "Sem cobrança"
      : l.tratamento === "A_CLASSIFICAR" ? "A classificar"
      : l.tratamento === "INDEFINIDO" ? "NCM sem cálculo cadastrado"
      : l.logicaNome || "Calculado";

  /** Tabela com cabeçalho azul e linhas zebradas; repete o cabeçalho ao virar a página. */
  function tabelaDiz(
    cols: { t: string; w: number; dir?: boolean }[],
    linhas: { v: string[]; cores?: (RGB | null)[]; negrito?: boolean[] }[],
    total?: string[],
    alt = 19,
  ) {
    const lu = larguraUtil();
    const soma = cols.reduce((s, c) => s + c.w, 0);
    const ws = cols.map((c) => (c.w / soma) * lu);
    const cab = () => {
      pag.drawRectangle({ x: M, y: y - alt - 2, width: lu, height: alt + 2, color: C.navy });
      let x = M;
      cols.forEach((c, i) => {
        if (c.dir) textoDir(c.t, x + ws[i] - 9, y - 13, 7.8, negrito, C.branco); else texto(c.t, x + 9, y - 13, 7.8, negrito, C.branco);
        x += ws[i];
      });
      y -= alt + 2;
    };
    garantir(alt * 3);
    cab();
    linhas.forEach((l, k) => {
      if (y - alt < RODAPE + 6) { pag = novaPagina(RETRATO); y = RETRATO.h - FAIXA - 30; cab(); }
      if (k % 2 === 0) pag.drawRectangle({ x: M, y: y - alt, width: lu, height: alt, color: C.fundo });
      let x = M;
      l.v.forEach((v, i) => {
        const f = l.negrito?.[i] ? negrito : normal;
        const cor = l.cores?.[i] ?? C.texto;
        if (cols[i].dir) textoDir(v, x + ws[i] - 9, y - 13, 8.2, f, cor); else texto(v, x + 9, y - 13, 8.2, f, cor);
        x += ws[i];
      });
      y -= alt;
    });
    if (total) {
      if (y - alt < RODAPE + 6) { pag = novaPagina(RETRATO); y = RETRATO.h - FAIXA - 30; cab(); }
      pag.drawLine({ start: { x: M, y }, end: { x: M + lu, y }, thickness: 0.6, color: C.linha });
      let x = M;
      total.forEach((v, i) => {
        if (cols[i].dir) textoDir(v, x + ws[i] - 9, y - 13, 8.4, negrito, C.navy); else texto(v, x + 9, y - 13, 8.4, negrito, C.navy);
        x += ws[i];
      });
      y -= alt;
    }
    y -= 10;
  }

  function paginaResumo() {
    const cobrado = notasA.reduce((s, n) => s + n.icmsSefaz, 0);
    const diz = notasA.reduce((s, n) => s + dizDa(n), 0);
    const acima = notasA.filter((n) => excessoDa(n) >= MINIMO_CONTESTAR);
    const abaixo = notasA.filter((n) => excessoDa(n) <= -MINIMO_CONTESTAR);
    const semDif = notasA.length - acima.length - abaixo.length;
    const favoravel = acima.reduce((s, n) => s + excessoDa(n), 0);

    cabecalhoPagina("Resumo da auditoria");
    y += 8;
    texto(meta.razaoSocial.toUpperCase(), M, y, 9.5, normal, C.suave);
    y -= 14;
    texto([
      meta.cnpj ? `CNPJ ${formatCNPJ(meta.cnpj)}` : null,
      meta.inscricaoEstadual ? `IE ${formatIE(meta.inscricaoEstadual)}` : null,
      `Extrato: ${meta.numeroExtrato || "não informado"}`,
    ].filter(Boolean).join("  •  "), M, y, 8.5, normal, C.suave);
    y -= 22;

    const gapC = 12, cw2 = (larguraUtil() - gapC) / 2, chC = 66;
    const cards = [
      { r: "COBRANÇA SEFAZ", v: formatBRL(cobrado), d: `${notasA.length} ${notasA.length === 1 ? "nota conferida" : "notas conferidas"}`, cor: C.navy },
      { r: "CÁLCULO DIZ", v: formatBRL(diz), d: "Valor apurado pelo sistema", cor: C.navy },
      { r: "DIVERGÊNCIA FAVORÁVEL", v: formatBRL(favoravel), d: "Sujeita à validação fiscal", cor: navyMedio },
      { r: "REDUÇÃO POTENCIAL", v: pct2(cobrado > 0 ? favoravel / cobrado : 0), d: "Sobre a cobrança da SEFAZ", cor: navyMedio },
    ];
    cards.forEach((c, i) => {
      const x = M + (i % 2) * (cw2 + gapC);
      const yy = y - Math.floor(i / 2) * (chC + gapC);
      pag.drawRectangle({ x, y: yy - chC, width: cw2, height: chC, color: C.fundo });
      texto(c.r, x + 14, yy - 17, 7.5, negrito, C.suave);
      texto(c.v, x + 14, yy - 41, 17, negrito, c.cor);
      texto(c.d, x + 14, yy - 56, 7.5, normal, C.suave);
    });
    y -= chC * 2 + gapC + 26;

    texto("Cobrança x apuração", M, y, 12.5, negrito, C.navy);
    y -= 22;
    const lu = larguraUtil();
    const maior = Math.max(cobrado, diz, 0.01);
    for (const [rot, val, cor] of [["SEFAZ", cobrado, C.navy], ["DIZ", diz, navyMedio]] as const) {
      texto(rot, M, y, 8, negrito, C.suave);
      textoDir(formatBRL(val), M + lu, y, 9.5, negrito, C.navy);
      y -= 14;
      barra(M, y - 2, lu, 9, C.fundo);
      barra(M, y - 2, Math.max(9, (val / maior) * lu), 9, cor);
      y -= 24;
    }

    y -= 6;
    texto("Situação das notas fiscais", M, y, 12.5, negrito, C.navy);
    y -= 20;
    const total = Math.max(1, notasA.length);
    const partes = [
      { n: semDif, cor: navyMedio },
      { n: acima.length, cor: C.vermelho },
      { n: abaixo.length, cor: rgb(0.95, 0.66, 0.2) },
    ].filter((p) => p.n > 0);
    let xb = M;
    partes.forEach((p, i) => {
      const w = (p.n / total) * lu - (i < partes.length - 1 ? 2 : 0);
      barra(xb, y - 2, w, 11, p.cor);
      xb += w + 2;
    });
    if (!partes.length) barra(M, y - 2, lu, 11, C.fundo);
    y -= 18;
    texto(`${semDif} sem diferença relevante`, M, y, 8.5, negrito, navyMedio);
    textoDir(`${acima.length} acima do cálculo • ${abaixo.length} abaixo`, M + lu, y, 8.5, negrito, vermelhoTexto);
    y -= 12;
    texto(`Critério: diferença inferior a ${formatBRL(MINIMO_CONTESTAR)}.`, M, y, 7.5, normal, C.suave);
    y -= 24;

    const linhasNcm = analise?.ncms?.linhas ?? [];
    const totalItens = linhasNcm.reduce((s, l) => s + l.valorItens, 0);
    const top = [...linhasNcm].sort((a, b) => b.valorItens - a.valorItens)[0];
    if (top && top.valorItens > 0) {
      const h = 92;
      pag.drawRectangle({ x: M, y: y - h, width: lu, height: h, color: C.navy });
      texto("NCM DE MAIOR VALOR ADQUIRIDO", M + 16, y - 20, 7.5, negrito, C.azulClaro);
      const nome = quebrar(`${formatNcm(top.ncm)}  |  ${top.descricao}`, negrito, 12.5, lu - 190)[0];
      texto(nome, M + 16, y - 38, 12.5, negrito, C.branco);
      texto(formatBRL(top.valorItens), M + 16, y - 62, 20, negrito, C.branco);
      texto(`${pct2(totalItens > 0 ? top.valorItens / totalItens : 0)} dos itens analisados`, M + 16, y - 80, 7.5, normal, C.azulClaro);
      const cS = top.valorItens > 0 ? top.icmsSefaz / top.valorItens : 0;
      const cD = top.valorItens > 0 ? top.icmsCalculado / top.valorItens : 0;
      textoDir(pct2(cS), M + lu - 16, y - 56, 24, negrito, C.branco);
      textoDir(Math.abs(cS - cD) < 0.00005 ? "ICMS Fronteira • SEFAZ e DIZ" : `Carga SEFAZ • DIZ ${pct2(cD)}`, M + lu - 16, y - 74, 7.5, normal, C.azulClaro);
      y -= h + 18;

      const cobradas = linhasNcm.filter((l) => l.valorItens > 0 && l.icmsSefaz >= 0.01);
      const maiorCarga = [...cobradas].sort((a, b) => b.icmsSefaz / b.valorItens - a.icmsSefaz / a.valorItens)[0];
      const maiorReais = [...cobradas].sort((a, b) => b.icmsSefaz - a.icmsSefaz)[0];
      if (maiorCarga && maiorReais) {
        paragrafo(
          `Atenção: o maior percentual de cobrança foi de ${maiorCarga.descricao} (${pct2(maiorCarga.icmsSefaz / maiorCarga.valorItens)} do valor do item). A maior cobrança em reais foi de ${maiorReais.descricao} (${formatBRL(maiorReais.icmsSefaz)}).`,
          9.5, negrito, C.navy,
        );
        y -= 4;
      }
    }
    paragrafo(`Fonte: auditoria DIZ, competência ${meta.periodoFiscal}. Valores não constituem validação do enquadramento fiscal.`, 7.5);
  }

  function paginaNcms() {
    const linhasNcm = analise?.ncms?.linhas ?? [];
    if (!linhasNcm.length) return;
    pag = novaPagina(RETRATO);
    y = RETRATO.h - FAIXA - 34;
    cabecalhoPagina("Tributação dos principais NCMs", "Ranking por valor adquirido, com destaque para a carga efetiva do ICMS Fronteira.");
    texto("Maiores compras e percentuais aplicados", M, y, 12.5, negrito, C.navy);
    y -= 12;
    const ordenadas = [...linhasNcm].sort((a, b) => b.valorItens - a.valorItens);
    const MAX = 16;
    const mostradas = ordenadas.slice(0, MAX);
    const resto = ordenadas.slice(MAX);
    const carga = (v: number, base: number) => (base > 0 ? v / base : 0);
    const linhas = mostradas.map((l) => {
      const cS = carga(l.icmsSefaz, l.valorItens), cD = carga(l.icmsCalculado, l.valorItens);
      return {
        v: [formatNcm(l.ncm), quebrar(l.descricao, normal, 8.2, 150)[0], brl(l.valorItens), brl(l.icmsSefaz), pct2(cS), pct2(cD)],
        negrito: [true, false, false, false, true, true],
        cores: [C.navy, null, null, null, cS - cD > 0.00005 ? vermelhoTexto : C.navy, navyMedio],
      };
    });
    if (resto.length) {
      const v = resto.reduce((s, l) => s + l.valorItens, 0), sz = resto.reduce((s, l) => s + l.icmsSefaz, 0), dz = resto.reduce((s, l) => s + l.icmsCalculado, 0);
      linhas.push({ v: ["Demais", `${resto.length} NCMs`, brl(v), brl(sz), pct2(carga(sz, v)), pct2(carga(dz, v))], negrito: [true, false, false, false, true, true], cores: [C.navy, C.suave, null, null, C.navy, navyMedio] });
    }
    const tv = linhasNcm.reduce((s, l) => s + l.valorItens, 0), ts = linhasNcm.reduce((s, l) => s + l.icmsSefaz, 0), td = linhasNcm.reduce((s, l) => s + l.icmsCalculado, 0);
    tabelaDiz(
      [{ t: "NCM", w: 1.1 }, { t: "Produto", w: 2.1 }, { t: "Compras (R$)", w: 1.4, dir: true }, { t: "SEFAZ (R$)", w: 1.1, dir: true }, { t: "% SEFAZ", w: 0.9, dir: true }, { t: "% DIZ", w: 0.9, dir: true }],
      linhas,
      ["Total dos itens (R$)", "", brl(tv), brl(ts), pct2(carga(ts, tv)), pct2(carga(td, tv))],
    );

    const cargas = linhasNcm.filter((l) => l.valorItens > 0 && l.icmsSefaz >= 0.01)
      .map((l) => ({ nome: l.descricao, c: l.icmsSefaz / l.valorItens }))
      .sort((a, b) => b.c - a.c).slice(0, 4);
    if (cargas.length) {
      garantir(40 + cargas.length * 24);
      y -= 6;
      texto("Maior carga efetiva cobrada pela SEFAZ", M, y, 12.5, negrito, C.navy);
      y -= 24;
      const lu = larguraUtil(), xi = M + 150, wb = lu - 150 - 70, maxC = cargas[0].c || 1;
      cargas.forEach((c) => {
        texto(quebrar(c.nome, negrito, 8.5, 140)[0], M, y, 8.5, negrito, C.navy);
        barra(xi, y - 2, wb, 9, C.fundo);
        barra(xi, y - 2, Math.max(9, (c.c / maxC) * wb), 9, C.vermelho);
        textoDir(pct2(c.c), M + lu, y, 10, negrito, vermelhoTexto);
        y -= 23;
      });
      y -= 2;
    }
    const nota = analise?.ncms?.notasRateadas
      ? ` Em ${analise.ncms.notasRateadas} ${analise.ncms.notasRateadas === 1 ? "nota" : "notas"} com mais de um NCM, a cobrança foi rateada entre os itens.`
      : "";
    paragrafo(`Carga efetiva = ICMS Fronteira ÷ valor dos itens. Não é a alíquota legal nem a MVA.${nota}`, 7.5);

    // Composição por tratamento
    const grupos = new Map<string, { sefaz: number; diz: number }>();
    for (const l of linhasNcm) {
      const g = grupos.get(rotuloTratamento(l)) ?? { sefaz: 0, diz: 0 };
      g.sefaz += l.icmsSefaz;
      g.diz += l.icmsCalculado;
      grupos.set(rotuloTratamento(l), g);
    }
    const lista = Array.from(grupos, ([rot, g]) => ({ rot, ...g })).sort((a, b) => b.sefaz - a.sefaz);
    garantir(80);
    y -= 10;
    texto("Composição por tratamento", M, y, 12.5, negrito, C.navy);
    y -= 12;
    tabelaDiz(
      [{ t: "Tratamento no DIZ", w: 3 }, { t: "SEFAZ", w: 1.2, dir: true }, { t: "DIZ", w: 1.2, dir: true }],
      lista.map((g) => ({ v: [g.rot, formatBRL(g.sefaz), formatBRL(g.diz)], negrito: [false, false, true], cores: [null, null, navyMedio] })),
      ["Total", formatBRL(lista.reduce((s, g) => s + g.sefaz, 0)), formatBRL(lista.reduce((s, g) => s + g.diz, 0))],
    );
    const semItens = analise?.ncms?.notasSemItens ?? 0;
    if (semItens > 0) paragrafo(`${semItens} ${semItens === 1 ? "nota não tem" : "notas não têm"} os itens do XML guardados e ${semItens === 1 ? "fica" : "ficam"} fora da análise por NCM.`, 7.5);
  }

  function paginaConferencia() {
    if (!notasA.length) return;
    pag = novaPagina(RETRATO);
    y = RETRATO.h - FAIXA - 34;
    cabecalhoPagina("Conferência de notas fiscais", "Relação completa das notas do extrato, ordenada pelas maiores divergências.");
    const ordem = [...notasA].sort((a, b) => excessoDa(b) - excessoDa(a) || b.vNF - a.vNF);
    const top = ordem[0];
    const lu = larguraUtil();
    if (top && excessoDa(top) >= MINIMO_CONTESTAR) {
      const item = [...(top.itens?.itens ?? [])].sort((a, b) => b.valor - a.valor)[0];
      const h = 78;
      pag.drawRectangle({ x: M, y: y - h, width: lu, height: h, color: C.navy });
      texto(quebrar(`MAIOR DIVERGÊNCIA  |  NF ${top.nNF}${top.nomeEmitente ? `  •  ${top.nomeEmitente.toUpperCase()}` : ""}`, negrito, 7.5, lu - 170)[0], M + 16, y - 18, 7.5, negrito, C.azulClaro);
      texto(quebrar(item ? `${item.descricao} • NCM ${formatNcm(item.ncm)}` : `Nota ${top.nNF}`, negrito, 12, lu - 170)[0], M + 16, y - 36, 12, negrito, C.branco);
      texto(`Mercadoria: ${formatBRL(top.vNF)}  •  DIZ: ${formatBRL(dizDa(top))}`, M + 16, y - 52, 8.5, normal, C.azulClaro);
      texto(`SEFAZ / diferença: ${formatBRL(top.icmsSefaz)} / ${formatBRL(excessoDa(top))}`, M + 16, y - 66, 8.5, negrito, C.branco);
      textoDir(pct2(top.vNF > 0 ? top.icmsSefaz / top.vNF : 0), M + lu - 16, y - 40, 22, negrito, rgb(1, 0.7, 0.7));
      textoDir("Carga efetiva SEFAZ", M + lu - 16, y - 56, 7.5, normal, C.azulClaro);
      y -= h + 18;
    }
    tabelaDiz(
      [{ t: "NF", w: 0.9 }, { t: "Fornecedor", w: 1.9 }, { t: "Valor NF (R$)", w: 1.3, dir: true }, { t: "SEFAZ (R$)", w: 1.1, dir: true }, { t: "DIZ (R$)", w: 1.1, dir: true }, { t: "Excesso (R$)", w: 1.1, dir: true }],
      ordem.map((n) => {
        const ex = excessoDa(n);
        return {
          v: [n.nNF, quebrar(n.nomeEmitente || "-", normal, 8.2, 120)[0], brl(n.vNF), brl(n.icmsSefaz), brl(dizDa(n)), brl(ex)],
          negrito: [true, false, false, false, false, ex >= MINIMO_CONTESTAR],
          cores: [C.navy, null, null, null, null, ex >= MINIMO_CONTESTAR ? vermelhoTexto : ex <= -MINIMO_CONTESTAR ? navyMedio : C.suave],
        };
      }),
      ["Total", "", brl(notasA.reduce((s, n) => s + n.vNF, 0)), brl(notasA.reduce((s, n) => s + n.icmsSefaz, 0)), brl(notasA.reduce((s, n) => s + dizDa(n), 0)), brl(notasA.reduce((s, n) => s + excessoDa(n), 0))],
      17,
    );
    // Nota curta: só entra se couber na página (não abre uma página só para ela).
    if (y - 14 >= RODAPE + 6) paragrafo("Excesso = cobrança da SEFAZ menos o cálculo do DIZ. Valor negativo: a SEFAZ cobrou abaixo do cálculo.", 7.5);
  }

  if (analise) {
    paginaResumo();
    pag = novaPagina(RETRATO);
    y = RETRATO.h - FAIXA - 34;
  }

  // ── Cabeçalho do conteúdo ──
  texto("Contestação do ICMS Fronteira", M, y, 20, negrito, C.navy);
  y -= 18;
  texto(meta.razaoSocial.toUpperCase(), M, y, 9.5, normal, C.suave);
  y -= 13;
  const dados = [
    meta.cnpj ? `CNPJ ${formatCNPJ(meta.cnpj)}` : null,
    meta.inscricaoEstadual ? `IE ${formatIE(meta.inscricaoEstadual)}` : null,
    `Período ${meta.periodoFiscal}`,
    `Extrato ${meta.numeroExtrato || "não informado"}`,
  ].filter(Boolean).join("  •  ");
  texto(dados, M, y, 8.5, normal, C.suave);
  y -= 26;

  // ── 1. Quanto pagar e quanto contestar ──
  titulo("1. Quanto pagar e quanto contestar");
  const gap = 10, cw = (larguraUtil() - gap * 2) / 3, ch = 64;
  const cartoes = [
    { rotulo: "TOTAL COBRADO PELA SEFAZ", valor: formatBRL(r.totalCobrado), det: prazo ? `Vencimento ${prazo}` : "Valor do extrato", escuro: false },
    { rotulo: "(-) CONTESTAR", valor: formatBRL(r.totalContestar), det: prazo ? `Até ${prazo}, antes de pagar` : "Antes de pagar", escuro: false },
    { rotulo: "(=) PAGAR", valor: formatBRL(r.totalPagar), det: prazo ? `Até ${prazo}` : "No vencimento do extrato", escuro: true },
  ];
  cartoes.forEach((c, i) => {
    const x = M + i * (cw + gap);
    pag.drawRectangle({ x, y: y - ch, width: cw, height: ch, color: c.escuro ? C.navy : C.fundo });
    texto(c.rotulo, x + 12, y - 16, 7.5, negrito, c.escuro ? C.azulClaro : C.suave);
    texto(c.valor, x + 12, y - 38, 16, negrito, c.escuro ? C.branco : C.navy);
    texto(c.det, x + 12, y - 53, 7.5, normal, c.escuro ? C.azulClaro : C.suave);
  });
  y -= ch + 24;

  // ── Tabela simples (seções 2 e 3) ──
  function tabela(cols: { t: string; w: number; dir?: boolean }[], linhas: string[][], total?: string[]) {
    const lu = larguraUtil();
    const soma = cols.reduce((s, c) => s + c.w, 0);
    const ws = cols.map((c) => (c.w / soma) * lu);
    const alt = 18;
    garantir(alt * 2 + 4);
    pag.drawRectangle({ x: M, y: y - alt, width: lu, height: alt, color: C.navy });
    let x = M;
    cols.forEach((c, i) => {
      if (c.dir) textoDir(c.t, x + ws[i] - 8, y - 12, 8, negrito, C.branco); else texto(c.t, x + 8, y - 12, 8, negrito, C.branco);
      x += ws[i];
    });
    y -= alt;
    linhas.forEach((l, k) => {
      garantir(alt);
      if (k % 2 === 0) pag.drawRectangle({ x: M, y: y - alt, width: lu, height: alt, color: C.fundo });
      let xx = M;
      l.forEach((v, i) => {
        if (cols[i].dir) textoDir(v, xx + ws[i] - 8, y - 12, 8.5); else texto(v, xx + 8, y - 12, 8.5);
        xx += ws[i];
      });
      y -= alt;
    });
    if (total) {
      garantir(alt);
      pag.drawLine({ start: { x: M, y }, end: { x: M + lu, y }, thickness: 0.8, color: C.navy });
      let xx = M;
      total.forEach((v, i) => {
        if (cols[i].dir) textoDir(v, xx + ws[i] - 8, y - 12, 8.5, negrito, C.navy); else texto(v, xx + 8, y - 12, 8.5, negrito, C.navy);
        xx += ws[i];
      });
      y -= alt;
    }
    y -= 18;
  }

  // ── 2. O que compõe o valor a pagar ──
  titulo("2. O que compõe o valor a pagar");
  tabela(
    [{ t: "Tipo", w: 3 }, { t: "Valor (R$)", w: 1.4, dir: true }, { t: "% do total", w: 1, dir: true }],
    r.composicao.map((c) => [c.rotulo, brl(c.valor), pct(c.parte)]),
    ["TOTAL A PAGAR", brl(r.totalPagar), r.totalPagar > 0 ? "100,0%" : "-"],
  );

  // ── 3. O que contestar, por motivo da SEFAZ ──
  titulo("3. O que contestar, por motivo da SEFAZ");
  if (r.porMotivo.length) {
    tabela(
      [{ t: "Motivo na SEFAZ", w: 3 }, { t: "Contestado (R$)", w: 1.4, dir: true }, { t: "Notas", w: 1, dir: true }],
      r.porMotivo.map((m) => [m.motivo, brl(m.valor), String(m.notas)]),
      ["TOTAL CONTESTADO", brl(r.totalContestar), String(r.notas.length)],
    );
  } else {
    garantir(30);
    texto("Nenhuma nota a contestar: a cobrança da SEFAZ bate com o cálculo. Pague o valor do extrato no vencimento.", M, y, 9, normal, C.suave);
    y -= 26;
  }

  // ── 4. Passo a passo no e-Fisco + observações ──
  function blocoTexto(cabecalho: string, itens: string[], numerar: boolean) {
    garantir(40);
    pag.drawRectangle({ x: M, y: y - 18, width: larguraUtil(), height: 18, color: C.navy });
    texto(cabecalho, M + 8, y - 12, 8.5, negrito, C.branco);
    y -= 30;
    itens.forEach((t, i) => {
      const prefixo = numerar ? `${i + 1}. ` : "";
      const recuo = numerar ? normal.widthOfTextAtSize(prefixo, 8.5) : 0;
      const linhas = quebrar(t, normal, 8.5, larguraUtil() - recuo - 4);
      garantir(linhas.length * 11.5 + 6);
      if (numerar) texto(prefixo, M, y, 8.5, negrito, C.vermelho);
      linhas.forEach((l, k) => texto(l, M + recuo, y - k * 11.5, 8.5));
      y -= linhas.length * 11.5 + 7;
    });
    y -= 10;
  }

  if (r.notas.length) {
    const ate = prazo ? `até ${prazo}` : "no vencimento do extrato";
    blocoTexto("4. Passo a passo no e-Fisco", [
      "Abra Extrato Contribuinte - CONTESTAÇÃO e marque as notas da tabela Notas a contestar, nas próximas páginas.",
      "Em cada nota, escolha o motivo, digite o ICMS declarado e cole o texto no campo Descrição.",
      r.comprovantes.length
        ? `Anexe a cópia da NF-e e os comprovantes de recolhimento (GNRE ou DIFAL) já feitos pelos fornecedores: ${listar(r.comprovantes)}.`
        : "Anexe a cópia da NF-e de cada nota contestada.",
      "Confira tudo antes de encerrar: só é aceito um processo por período, e não dá para incluir notas nem trocar o motivo depois.",
      "Emita o DAE pela tela da contestação, com Incluir valor declarado no DAE em Sim. O DAE comum do extrato sai com o valor total.",
      `Pague ${ate}. Sem esse pagamento, a cobrança do valor contestado não é suspensa.`,
    ], true);
  }
  const obs: string[] = [];
  if (r.porMotivo.some((m) => !/^\d+\s*-/.test(m.motivo))) obs.push("Códigos: só o 214 (OUTROS) aparece no informativo da SEFAZ. Para os outros motivos, procure pelo nome na lista do e-Fisco.");
  obs.push(r.notasRateadas
    ? `Divisão por tipo: calculada pelos itens dos XMLs. Em ${r.notasRateadas} ${r.notasRateadas === 1 ? "nota com itens de tipos diferentes, o valor foi rateado" : "notas com itens de tipos diferentes, o valor foi rateado"}.`
    : "Divisão por tipo: calculada pelos itens dos XMLs.");
  obs.push("Motivos e textos sugeridos pela plataforma a partir dos XMLs e revisados pela equipe. Confira antes de enviar.");
  obs.push(`Fonte das regras: ${FONTE_REGRAS}`);
  blocoTexto("Observações", obs, false);

  if (analise) {
    paginaNcms();
    paginaConferencia();
  }

  // ── 5. Notas a contestar (páginas deitadas) ──
  if (r.notas.length) {
    const cols = [
      { t: "Registro de nota", w: 84 }, { t: "NF", w: 46 }, { t: "Fornecedor", w: 74 },
      { t: "ICMS cobrado (R$)", w: 58, dir: true }, { t: "ICMS declarado: digitar (R$)", w: 62, dir: true },
      { t: "Contestado (R$)", w: 58, dir: true }, { t: "Motivo na SEFAZ", w: 70 },
      { t: "Por que contestar", w: 116 }, { t: "Texto para o campo Descrição", w: 0 },
    ];
    const lu = PAISAGEM.w - M * 2;
    cols[cols.length - 1].w = lu - cols.slice(0, -1).reduce((s, c) => s + c.w, 0);
    const T = 6.8, LH = 8.4, PAD = 4;

    const cabecalhoTabela = (primeira: boolean) => {
      pag = novaPagina(PAISAGEM);
      y = PAISAGEM.h - FAIXA - 30;
      if (primeira) {
        texto(`5. Notas a contestar - extrato ${meta.numeroExtrato || "não informado"} - período ${meta.periodoFiscal}`, M, y, 12.5, negrito, C.navy);
        y -= 14;
      }
      const linhasCab = cols.map((c) => quebrar(c.t, negrito, T, c.w - PAD * 2));
      const h = Math.max(...linhasCab.map((l) => l.length)) * LH + PAD * 2;
      pag.drawRectangle({ x: M, y: y - h, width: lu, height: h, color: C.navy });
      let x = M;
      cols.forEach((c, i) => {
        linhasCab[i].forEach((l, k) => {
          const yy = y - PAD - T - k * LH + 1;
          if (c.dir) textoDir(l, x + c.w - PAD, yy, T, negrito, C.branco); else texto(l, x + PAD, yy, T, negrito, C.branco);
        });
        x += c.w;
      });
      y -= h;
    };

    cabecalhoTabela(true);
    r.notas.forEach((n, k) => {
      const valores = [n.registro || "-", n.nNF, n.fornecedor, brl(n.cobrado), brl(n.declarado), brl(n.contestado), n.motivo, n.resumo, n.texto];
      const linhas = valores.map((v, i) => quebrar(v, normal, T, cols[i].w - PAD * 2));
      const h = Math.max(...linhas.map((l) => l.length)) * LH + PAD * 2;
      if (y - h < RODAPE + 4) cabecalhoTabela(false);
      if (k % 2 === 0) pag.drawRectangle({ x: M, y: y - h, width: lu, height: h, color: C.fundo });
      let x = M;
      cols.forEach((c, i) => {
        if (i === 4) pag.drawRectangle({ x, y: y - h, width: c.w, height: h, color: C.amarelo });
        linhas[i].forEach((l, j) => {
          const yy = y - PAD - T - j * LH + 1;
          if (c.dir) textoDir(l, x + c.w - PAD, yy, T); else texto(l, x + PAD, yy, T);
        });
        x += c.w;
      });
      pag.drawLine({ start: { x: M, y: y - h }, end: { x: M + lu, y: y - h }, thickness: 0.3, color: C.linha });
      y -= h;
    });
    if (y - 18 < RODAPE + 4) cabecalhoTabela(false);
    pag.drawRectangle({ x: M, y: y - 16, width: lu, height: 16, color: C.fundo });
    pag.drawLine({ start: { x: M, y }, end: { x: M + lu, y }, thickness: 0.8, color: C.navy });
    let x = M;
    const totais = ["TOTAL", "", "", brl(r.notas.reduce((s, n) => s + n.cobrado, 0)), brl(r.notas.reduce((s, n) => s + n.declarado, 0)), brl(r.totalContestar), "", "", ""];
    cols.forEach((c, i) => {
      if (totais[i]) { if (c.dir) textoDir(totais[i], x + c.w - PAD, y - 11, T + 0.4, negrito, C.navy); else texto(totais[i], x + PAD, y - 11, T + 0.4, negrito, C.navy); }
      x += c.w;
    });
  }

  // Numeração "01 / 03"
  const tot = String(paginas.length).padStart(2, "0");
  paginas.forEach((p, i) => {
    const t = `${String(i + 1).padStart(2, "0")} / ${tot}`;
    p.drawText(t, { x: p.getWidth() - M - negrito.widthOfTextAtSize(t, 7.5), y: 17, size: 7.5, font: negrito, color: C.navy });
  });
  return pdf.save();
}

function listar(nomes: string[]) {
  return nomes.length <= 1 ? nomes.join("") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

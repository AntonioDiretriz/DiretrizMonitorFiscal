import type { PDFFont, PDFImage, PDFPage, RGB } from "pdf-lib";
import { formatBRL, formatCNPJ, formatDateShort, formatIE } from "./format";
import { FONTE_REGRAS, type RelatorioContestacao } from "./contestacao";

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

export async function gerarContestacaoPDF(r: RelatorioContestacao, meta: MetaContestacao, logoBrancoPng: Uint8Array): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Contestação ICMS Fronteira ${meta.periodoFiscal} - ${meta.razaoSocial}`);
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
    p.drawText("Diretriz Contabilidade e Consultoria  |  Contestação ICMS Fronteira", { x: M, y: 17, size: 7, font: normal, color: C.suave });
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

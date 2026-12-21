import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import {
  formatBRL,
  formatCNPJ,
  formatDateShort,
  formatIE,
  formatPeriodoFiscal,
} from "./format";
import type { InsightsNcm, LinhaNcm } from "./insights-ncm";
import type { ConferenciaNotaExport } from "./exportar";

export interface NotaRelatorio extends ConferenciaNotaExport {
  nomeEmitente?: string | null;
  /** Nota tratada como uso e consumo (rateio por valor dos itens). */
  usoConsumo?: boolean;
  /** false = o sistema não conseguiu calcular a nota; undefined = não informado. */
  calculada?: boolean;
}

export interface RelatorioConferenciaMeta {
  razaoSocial: string;
  cnpj?: string | null;
  inscricaoEstadual?: string | null;
  /** Formato "MM/YYYY". */
  periodoFiscal: string;
  numeroExtrato?: string | null;
  dataAuditoria?: string | null;
}

/** Mesma tolerância da tela de auditoria: diferença menor que R$ 1,00 é considerada conferida. */
const TOLERANCIA = 1;

export function resumirNotas(notas: ConferenciaNotaExport[]) {
  const soma = (
    lista: ConferenciaNotaExport[],
    campo: "vNF" | "icmsSefaz" | "icmsCalculado" | "diferenca",
  ) => lista.reduce((s, n) => s + n[campo], 0);
  const sefazMaior = notas.filter((n) => n.diferenca <= -TOLERANCIA);
  const sefazMenor = notas.filter((n) => n.diferenca >= TOLERANCIA);
  return {
    valorNotas: soma(notas, "vNF"),
    icmsSefaz: soma(notas, "icmsSefaz"),
    icmsCalculado: soma(notas, "icmsCalculado"),
    diferenca: soma(notas, "diferenca"),
    semDivergencia: notas.length - sefazMaior.length - sefazMenor.length,
    sefazMaior: { quantidade: sefazMaior.length, valor: Math.abs(soma(sefazMaior, "diferenca")) },
    sefazMenor: { quantidade: sefazMenor.length, valor: soma(sefazMenor, "diferenca") },
  };
}

const PAGINA = { largura: 595.28, altura: 841.89 };
const MARGEM = 36;
const LARGURA_UTIL = PAGINA.largura - MARGEM * 2;
const LIMITE_INFERIOR = 58;
const ALTURA_LINHA = 25;

/** NCMs detalhados na tabela; os demais são somados em uma linha. */
const MAX_NCMS = 15;
const ROTULO_TRATAMENTO: Partial<Record<LinhaNcm["tratamento"], string>> = {
  SEM_COBRANCA: "Sem cobrança",
  A_CLASSIFICAR: "A classificar",
  INDEFINIDO: "Sem regime cadastrado",
};

const contar = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;

export function formatNcm(ncm: string): string {
  return /^\d{8}$/.test(ncm) ? `${ncm.slice(0, 4)}.${ncm.slice(4, 6)}.${ncm.slice(6)}` : ncm;
}

/** Destaques da análise por NCM, em texto. */
export function frasesNcm(dados: InsightsNcm): string[] {
  const { linhas, cobradasSemCobranca, semCalculo } = dados;
  const nome = (l: LinhaNcm) => `${formatNcm(l.ncm)}${l.descricao ? ` (${l.descricao})` : ""}`;
  const frases: string[] = [];

  const totalSefaz = linhas.reduce((s, l) => s + l.icmsSefaz, 0);
  const maiores = [...linhas].sort((a, b) => b.icmsSefaz - a.icmsSefaz).slice(0, 3);
  if (linhas.length > 3 && totalSefaz > 0) {
    const parte = maiores.reduce((s, l) => s + l.icmsSefaz, 0) / totalSefaz;
    frases.push(
      `${maiores
        .map((l) => formatNcm(l.ncm))
        .join(", ")
        .replace(
          /, ([^,]*)$/,
          " e $1",
        )} concentram ${Math.round(parte * 100)}% do ICMS cobrado pela SEFAZ, entre ${linhas.length} NCMs.`,
    );
  }
  const porDiferenca = [...linhas].sort((a, b) => a.diferencaConferida - b.diferencaConferida);
  const acima = porDiferenca[0];
  if (acima && acima.diferencaConferida <= -TOLERANCIA)
    frases.push(
      `Entre as notas calculadas, maior cobrança acima do calculado: ${nome(acima)}, ${formatBRL(-acima.diferencaConferida)}.`,
    );
  const abaixo = porDiferenca[porDiferenca.length - 1];
  if (abaixo && abaixo.diferencaConferida >= TOLERANCIA)
    frases.push(
      `Entre as notas calculadas, maior cobrança abaixo do calculado: ${nome(abaixo)}, ${formatBRL(abaixo.diferencaConferida)}.`,
    );
  if (semCalculo.notas > 0)
    frases.push(
      `${contar(semCalculo.notas, "nota não pôde ser calculada e entra", "notas não puderam ser calculadas e entram")} com ICMS calculado zero nos totais. A SEFAZ cobrou ${formatBRL(semCalculo.valor)} nelas.`,
    );
  if (cobradasSemCobranca.notas > 0)
    frases.push(
      `A SEFAZ cobrou ${formatBRL(cobradasSemCobranca.valor)} em ${contar(cobradasSemCobranca.notas, "nota", "notas")} só com NCMs classificados como sem cobrança.`,
    );
  const pendentes = linhas.filter((l) => l.tratamento === "A_CLASSIFICAR");
  if (pendentes.length > 0) {
    const lista = pendentes
      .slice(0, 5)
      .map((l) => formatNcm(l.ncm))
      .join(", ");
    const resto = pendentes.length > 5 ? ` e mais ${pendentes.length - 5}` : "";
    frases.push(
      `${contar(pendentes.length, "NCM ainda sem classificação", "NCMs ainda sem classificação")} na empresa: ${lista}${resto}.`,
    );
  }
  return frases;
}

/** Gera o relatório da auditoria em A4, na identidade visual da Diretriz. */
export async function gerarConferenciaPDF(
  notas: NotaRelatorio[],
  meta: RelatorioConferenciaMeta,
  logoPng: Uint8Array | ArrayBuffer,
  ncms: InsightsNcm | null = null,
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const hex = (h: string) =>
    rgb(
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255,
    );
  const COR = {
    navy: hex("0E173B"),
    vermelho: hex("EE343B"),
    verde: hex("006C36"),
    texto: hex("151A26"),
    suave: hex("5B6478"),
    claro: hex("B9C0D4"),
    borda: hex("E2E8F0"),
    fundo: hex("F5F7FA"),
    branco: rgb(1, 1, 1),
  };

  const pdf = await PDFDocument.create();
  const periodo = formatPeriodoFiscal(meta.periodoFiscal);
  pdf.setTitle(`Auditoria ICMS Fronteira - ${meta.razaoSocial} - ${periodo}`);
  pdf.setAuthor("Diretriz Contabilidade e Consultoria");
  pdf.setLanguage("pt-BR");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(logoPng);

  // As fontes padrão do PDF só cobrem WinAnsi; qualquer outro caractere faria o pdf-lib falhar.
  const suportados = new Set(normal.getCharacterSet());
  const limpar = (s: string) =>
    // Emojis somem; outro caractere fora do WinAnsi vira "?".
    Array.from(s.normalize("NFC").replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim())
      .map((c) => (suportados.has(c.codePointAt(0)!) ? c : "?"))
      .join("");

  let pagina: PDFPage;
  let y = 0;

  interface Estilo {
    tamanho?: number;
    fonte?: PDFFont;
    cor?: RGB;
    /** Alinha o fim do texto em x. */
    direita?: boolean;
    larguraMax?: number;
  }
  const escrever = (texto: string, x: number, yTexto: number, e: Estilo = {}) => {
    const { tamanho = 8, fonte = normal, cor = COR.texto, direita, larguraMax } = e;
    let t = limpar(texto);
    if (larguraMax && fonte.widthOfTextAtSize(t, tamanho) > larguraMax) {
      while (t && fonte.widthOfTextAtSize(`${t}...`, tamanho) > larguraMax) t = t.slice(0, -1);
      t = `${t.trimEnd()}...`;
    }
    const xFinal = direita ? x - fonte.widthOfTextAtSize(t, tamanho) : x;
    pagina.drawText(t, { x: xFinal, y: yTexto, size: tamanho, font: fonte, color: cor });
  };
  const retangulo = (x: number, yBase: number, width: number, height: number, color: RGB) =>
    pagina.drawRectangle({ x, y: yBase, width, height, color });
  const quebrar = (texto: string, larguraMax: number, tamanho: number): string[] => {
    const linhas: string[] = [];
    let atual = "";
    for (const palavra of limpar(texto).split(" ")) {
      let resto = palavra;
      const tentativa = atual ? `${atual} ${resto}` : resto;
      if (normal.widthOfTextAtSize(tentativa, tamanho) <= larguraMax) {
        atual = tentativa;
        continue;
      }
      if (atual) linhas.push(atual);
      while (normal.widthOfTextAtSize(resto, tamanho) > larguraMax) {
        let fim = resto.length;
        while (fim > 1 && normal.widthOfTextAtSize(resto.slice(0, fim), tamanho) > larguraMax)
          fim--;
        linhas.push(resto.slice(0, fim));
        resto = resto.slice(fim);
      }
      atual = resto;
    }
    if (atual) linhas.push(atual);
    return linhas;
  };
  const corDiferenca = (v: number) =>
    Math.abs(v) < 0.005 ? COR.suave : v < 0 ? COR.vermelho : COR.verde;

  const novaPagina = () => {
    const primeira = pdf.getPageCount() === 0;
    pagina = pdf.addPage([PAGINA.largura, PAGINA.altura]);
    const larguraLogo = primeira ? 150 : 96;
    const alturaLogo = (larguraLogo * logo.height) / logo.width;
    const topo = PAGINA.altura - 30;
    pagina.drawImage(logo, {
      x: MARGEM,
      y: topo - alturaLogo,
      width: larguraLogo,
      height: alturaLogo,
    });
    const direita = PAGINA.largura - MARGEM;
    if (primeira) {
      escrever("Relatório de auditoria", direita, topo - 15, {
        tamanho: 15,
        fonte: negrito,
        cor: COR.navy,
        direita: true,
      });
      escrever("ICMS Fronteira - Pernambuco", direita, topo - 29, {
        tamanho: 9,
        cor: COR.suave,
        direita: true,
      });
    } else {
      escrever(meta.razaoSocial, direita, topo - 9, {
        tamanho: 9,
        fonte: negrito,
        cor: COR.navy,
        direita: true,
        larguraMax: 370,
      });
      escrever(`Auditoria ICMS Fronteira - ${periodo}`, direita, topo - 20, {
        cor: COR.suave,
        direita: true,
      });
    }
    y = topo - alturaLogo - 12;
    retangulo(MARGEM, y, LARGURA_UTIL, 1.5, COR.vermelho);
    y -= 18;
  };

  // ── Identificação da empresa ─────────────────────────────
  const desenharEmpresa = () => {
    const altura = 78;
    retangulo(MARGEM, y - altura, LARGURA_UTIL, altura, COR.navy);
    retangulo(MARGEM, y - altura, 4, altura, COR.vermelho);
    escrever(meta.razaoSocial, MARGEM + 18, y - 25, {
      tamanho: 14,
      fonte: negrito,
      cor: COR.branco,
      larguraMax: LARGURA_UTIL - 36,
    });
    const campos: Array<[string, string]> = [
      ["CNPJ", formatCNPJ(meta.cnpj)],
      ["Inscrição estadual", meta.inscricaoEstadual ? formatIE(meta.inscricaoEstadual) : "—"],
      ["Período fiscal", periodo],
      ["Nº do extrato", meta.numeroExtrato || "—"],
      ["Data da auditoria", formatDateShort(meta.dataAuditoria)],
    ];
    const larguras = [116, 98, 98, 98, 85];
    let x = MARGEM + 18;
    campos.forEach(([rotulo, valor], i) => {
      escrever(rotulo, x, y - 48, { tamanho: 7.5, cor: COR.claro });
      escrever(valor, x, y - 61, {
        tamanho: 9,
        fonte: negrito,
        cor: COR.branco,
        larguraMax: larguras[i]! - 8,
      });
      x += larguras[i]!;
    });
    y -= altura + 14;
  };

  // ── Totais ───────────────────────────────────────────────
  const resumo = resumirNotas(notas);
  const desenharResumo = () => {
    const vao = 10;
    const largura = (LARGURA_UTIL - vao * 3) / 4;
    const altura = 50;
    const cartoes: Array<[string, string, RGB]> = [
      ["Notas conferidas", String(notas.length), COR.navy],
      ["ICMS cobrado pela SEFAZ", formatBRL(resumo.icmsSefaz), COR.navy],
      ["ICMS calculado", formatBRL(resumo.icmsCalculado), COR.navy],
      ["Diferença", formatBRL(resumo.diferenca), corDiferenca(resumo.diferenca)],
    ];
    cartoes.forEach(([rotulo, valor, cor], i) => {
      const x = MARGEM + i * (largura + vao);
      pagina.drawRectangle({
        x,
        y: y - altura,
        width: largura,
        height: altura,
        color: COR.fundo,
        borderColor: COR.borda,
        borderWidth: 0.75,
      });
      escrever(rotulo, x + 10, y - 17, { cor: COR.suave });
      escrever(valor, x + 10, y - 36, {
        tamanho: 13,
        fonte: negrito,
        cor,
        larguraMax: largura - 16,
      });
    });
    y -= altura + 18;

    const notasTxt = (q: number) => `${q} ${q === 1 ? "nota" : "notas"}`;
    const linhas: Array<[string, string]> = [
      [
        "SEFAZ cobrou acima do calculado",
        `${notasTxt(resumo.sefazMaior.quantidade)}, ${formatBRL(resumo.sefazMaior.valor)}`,
      ],
      [
        "SEFAZ cobrou abaixo do calculado",
        `${notasTxt(resumo.sefazMenor.quantidade)}, ${formatBRL(resumo.sefazMenor.valor)}`,
      ],
      ["Sem divergência (menos de R$ 1,00)", notasTxt(resumo.semDivergencia)],
    ];
    linhas.forEach(([rotulo, valor]) => {
      escrever(rotulo, MARGEM, y, { tamanho: 9, cor: COR.suave });
      escrever(valor, MARGEM + 175, y, { tamanho: 9, fonte: negrito });
      y -= 14;
    });
    escrever("Diferença = ICMS calculado menos ICMS cobrado pela SEFAZ.", MARGEM, y, {
      tamanho: 7.5,
      cor: COR.suave,
    });
    y -= 24;
  };

  // ── Tabela de notas ──────────────────────────────────────
  const fimColuna = [0, 1, 2, 3].map((i) => PAGINA.largura - MARGEM - 8 - (3 - i) * 70);
  const xEmitente = MARGEM + 62;
  const larguraEmitente = fimColuna[0]! - 64 - xEmitente;

  const cabecalhoTabela = () => {
    retangulo(MARGEM, y - 20, LARGURA_UTIL, 20, COR.navy);
    const estilo = { fonte: negrito, cor: COR.branco };
    escrever("Nota", MARGEM + 8, y - 13, estilo);
    escrever("Emitente", xEmitente, y - 13, estilo);
    ["Valor da nota", "ICMS SEFAZ", "ICMS calculado", "Diferença"].forEach((t, i) =>
      escrever(t, fimColuna[i]!, y - 13, { ...estilo, direita: true }),
    );
    y -= 20;
  };
  const tituloSecao = (texto: string) => {
    escrever(texto, MARGEM, y, { tamanho: 11, fonte: negrito, cor: COR.navy });
    y -= 10;
  };

  // ── Análise por NCM ──────────────────────────────────────
  const desenharNcms = (dados: InsightsNcm) => {
    tituloSecao("Análise por NCM");
    y -= 6;
    for (const frase of frasesNcm(dados)) {
      const linhas = quebrar(frase, LARGURA_UTIL - 12, 9);
      if (y - linhas.length * 12 < LIMITE_INFERIOR) novaPagina();
      retangulo(MARGEM, y + 1, 4, 4, COR.vermelho);
      for (const linha of linhas) {
        escrever(linha, MARGEM + 12, y, { tamanho: 9 });
        y -= 12;
      }
      y -= 3;
    }
    y -= 5;

    const fim = [0, 1, 2, 3].map((i) => PAGINA.largura - MARGEM - 8 - (3 - i) * 70);
    const fimNotas = fim[0]! - 72;
    const xProduto = MARGEM + 62;
    const larguraProduto = fimNotas - 28 - xProduto;
    const cabecalho = () => {
      retangulo(MARGEM, y - 20, LARGURA_UTIL, 20, COR.navy);
      const estilo = { fonte: negrito, cor: COR.branco };
      escrever("NCM", MARGEM + 8, y - 13, estilo);
      escrever("Produto e tratamento", xProduto, y - 13, estilo);
      escrever("Notas", fimNotas, y - 13, { ...estilo, direita: true });
      ["Valor dos itens", "ICMS SEFAZ", "ICMS calculado", "Diferença"].forEach((t, i) =>
        escrever(t, fim[i]!, y - 13, { ...estilo, direita: true }),
      );
      y -= 20;
    };
    const pct = (parte: number, total: number) =>
      total > 0 ? `${((parte / total) * 100).toFixed(1).replace(".", ",")}%` : "";

    if (y - 80 < LIMITE_INFERIOR) novaPagina();
    cabecalho();
    const visiveis = dados.linhas.slice(0, MAX_NCMS);
    const demais = dados.linhas.slice(MAX_NCMS);
    visiveis.forEach((l, i) => {
      if (y - ALTURA_LINHA < LIMITE_INFERIOR) {
        novaPagina();
        cabecalho();
      }
      if (i % 2 === 1) retangulo(MARGEM, y - ALTURA_LINHA, LARGURA_UTIL, ALTURA_LINHA, COR.fundo);
      const tratamento = ROTULO_TRATAMENTO[l.tratamento] ?? l.logicaNome ?? "Calculado";
      const sub = { tamanho: 7, cor: COR.suave };
      escrever(formatNcm(l.ncm), MARGEM + 8, y - 15.5, { fonte: negrito });
      escrever(l.descricao || "Sem descrição", xProduto, y - 11, {
        tamanho: 7.5,
        larguraMax: larguraProduto,
      });
      escrever(tratamento, xProduto, y - 20, {
        ...sub,
        cor: l.tratamento === "A_CLASSIFICAR" ? COR.vermelho : COR.suave,
        larguraMax: larguraProduto,
      });
      escrever(String(l.notas), fimNotas, y - 15.5, { direita: true });
      escrever(formatBRL(l.valorItens), fim[0]!, y - 15.5, { direita: true });
      [l.icmsSefaz, l.icmsCalculado].forEach((v, k) => {
        escrever(formatBRL(v), fim[k + 1]!, y - 11, { direita: true });
        escrever(pct(v, l.valorItens), fim[k + 1]!, y - 20, { ...sub, direita: true });
      });
      escrever(formatBRL(l.diferenca), fim[3]!, y - 15.5, {
        direita: true,
        fonte: negrito,
        cor: corDiferenca(l.diferenca),
      });
      y -= ALTURA_LINHA;
    });

    const linhaSoma = (rotulo: string, linhas: LinhaNcm[], fonte: PDFFont) => {
      if (y - 22 < LIMITE_INFERIOR) {
        novaPagina();
        cabecalho();
      }
      retangulo(MARGEM, y - 0.75, LARGURA_UTIL, 0.75, fonte === negrito ? COR.navy : COR.borda);
      escrever(rotulo, MARGEM + 8, y - 14, { fonte });
      const soma = (f: (l: LinhaNcm) => number) => linhas.reduce((s, l) => s + f(l), 0);
      const valores = [
        soma((l) => l.valorItens),
        soma((l) => l.icmsSefaz),
        soma((l) => l.icmsCalculado),
        soma((l) => l.diferenca),
      ];
      valores.forEach((v, i) =>
        escrever(formatBRL(v), fim[i]!, y - 14, {
          fonte,
          direita: true,
          cor: i === 3 ? corDiferenca(v) : COR.texto,
        }),
      );
      y -= 22;
    };
    if (demais.length > 0)
      linhaSoma(`Demais ${demais.length} ${demais.length === 1 ? "NCM" : "NCMs"}`, demais, normal);
    linhaSoma("Total analisado", dados.linhas, negrito);

    const observacoes = [
      "Ordenado pela maior diferença. O percentual é o ICMS sobre o valor dos itens. O tratamento segue o regime cadastrado em Fronteira > NCMs e regimes.",
      dados.notasRateadas > 0
        ? `Em ${contar(dados.notasRateadas, "nota", "notas")} com mais de um NCM, os valores por NCM são estimados por rateio, porque a SEFAZ cobra por nota.`
        : "",
      dados.notasSemItens > 0
        ? `${contar(dados.notasSemItens, "nota ficou", "notas ficaram")} fora desta análise por não ter os itens do XML guardados.`
        : "",
    ];
    y -= 8;
    for (const linha of quebrar(observacoes.filter(Boolean).join(" "), LARGURA_UTIL, 7.5)) {
      if (y < LIMITE_INFERIOR) novaPagina();
      escrever(linha, MARGEM, y, { tamanho: 7.5, cor: COR.suave });
      y -= 10;
    }
    y -= 16;
  };

  novaPagina();
  desenharEmpresa();
  desenharResumo();
  if (ncms) desenharNcms(ncms);
  else {
    escrever(
      "Análise por NCM indisponível: esta auditoria foi salva sem os itens dos XMLs. Salve a auditoria de novo para incluir a análise.",
      MARGEM,
      y,
      {
        cor: COR.suave,
      },
    );
    y -= 24;
  }
  // Título, cabeçalho e ao menos duas linhas juntos.
  if (y - 90 < LIMITE_INFERIOR) novaPagina();
  tituloSecao("Notas conferidas");
  cabecalhoTabela();

  const ordenadas = [...notas].sort((a, b) =>
    a.nNF.localeCompare(b.nNF, "pt-BR", { numeric: true }),
  );
  ordenadas.forEach((n, i) => {
    if (y - ALTURA_LINHA < LIMITE_INFERIOR) {
      novaPagina();
      cabecalhoTabela();
    }
    if (i % 2 === 1) retangulo(MARGEM, y - ALTURA_LINHA, LARGURA_UTIL, ALTURA_LINHA, COR.fundo);
    const yValor = y - 15.5;
    const cnpj = formatCNPJ(n.cnpjEmitente);
    escrever(n.nNF, MARGEM + 8, yValor, { fonte: negrito, larguraMax: 50 });
    if (n.nomeEmitente) {
      escrever(n.nomeEmitente, xEmitente, y - 11, { tamanho: 7.5, larguraMax: larguraEmitente });
      escrever(cnpj, xEmitente, y - 20, { tamanho: 7, cor: COR.suave });
    } else {
      escrever(cnpj, xEmitente, yValor);
    }
    escrever(formatBRL(n.vNF), fimColuna[0]!, yValor, { direita: true });
    escrever(formatBRL(n.icmsSefaz), fimColuna[1]!, yValor, { direita: true });
    escrever(
      `${formatBRL(n.icmsCalculado)}${n.icmsXmlEditado != null ? "*" : ""}`,
      fimColuna[2]!,
      yValor,
      { direita: true },
    );
    escrever(formatBRL(n.diferenca), fimColuna[3]!, yValor, {
      direita: true,
      fonte: negrito,
      cor: corDiferenca(n.diferenca),
    });
    y -= ALTURA_LINHA;
  });

  if (y - 22 < LIMITE_INFERIOR) {
    novaPagina();
    cabecalhoTabela();
  }
  retangulo(MARGEM, y - 0.75, LARGURA_UTIL, 0.75, COR.navy);
  escrever("Total", MARGEM + 8, y - 15, { fonte: negrito, cor: COR.navy });
  [resumo.valorNotas, resumo.icmsSefaz, resumo.icmsCalculado, resumo.diferenca].forEach((v, i) =>
    escrever(formatBRL(v), fimColuna[i]!, y - 15, {
      direita: true,
      fonte: negrito,
      cor: i === 3 ? corDiferenca(v) : COR.navy,
    }),
  );
  y -= 44;

  // ── Ajustes manuais ──────────────────────────────────────
  const editadas = ordenadas.filter((n) => n.icmsXmlEditado != null);
  if (editadas.length > 0) {
    if (y - 60 < LIMITE_INFERIOR) novaPagina();
    tituloSecao("* Valores ajustados manualmente");
    y -= 8;
    for (const n of editadas) {
      const motivo = [n.usoConsumo ? "Uso e consumo." : "", n.motivoEdicao ?? ""]
        .filter(Boolean)
        .join(" ");
      const linhas = quebrar(motivo || "Sem motivo informado.", LARGURA_UTIL - 150, 8);
      linhas.forEach((linha, i) => {
        if (y < LIMITE_INFERIOR) novaPagina();
        if (i === 0) {
          escrever(n.nNF, MARGEM, y, { fonte: negrito, larguraMax: 56 });
          escrever(formatBRL(n.icmsXmlEditado), MARGEM + 136, y, { direita: true });
        }
        escrever(linha, MARGEM + 150, y);
        y -= 11;
      });
      y -= 5;
    }
  }

  // ── Rodapé (precisa do total de páginas) ─────────────────
  const geradoEm = new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const paginas = pdf.getPages();
  paginas.forEach((p, i) => {
    pagina = p;
    retangulo(MARGEM, 42, LARGURA_UTIL, 0.75, COR.borda);
    escrever("Diretriz Contabilidade e Consultoria", MARGEM, 29, {
      tamanho: 7.5,
      fonte: negrito,
      cor: COR.navy,
    });
    escrever(
      `Gerado em ${geradoEm}   |   Página ${i + 1} de ${paginas.length}`,
      PAGINA.largura - MARGEM,
      29,
      {
        tamanho: 7.5,
        cor: COR.suave,
        direita: true,
      },
    );
  });

  return pdf.save();
}

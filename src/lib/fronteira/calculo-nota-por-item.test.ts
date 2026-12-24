import { describe, expect, it } from "vitest";
import {
  calcularNotaComOrigem,
  calcularNotaPorItem,
  calcularNotaComoUsoConsumo,
  type ContextoDaNota,
  type DadosCalculoPorItem,
} from "./calculo-nota-por-item";
import {
  calcularPorIcmsAntecipado,
  calcularPorLogicaSTPeso,
  calcularPorUsoConsumo,
  conferir,
  parseXMLNFe,
  type ExtratoSefaz,
  type NotaXML,
} from "./fronteiraFiscal";
import { avaliarFluxoDetalhado } from "./fluxo-calculo";
import type { CampoXmlDef } from "./campos-xml";
import {
  CAMPOS_PRE_CADASTRADOS,
  LOGICAS_PRE_CADASTRADAS,
} from "./fiscal-pe/logicas-pre-cadastradas";
import type { ContextoEntrada, PerfilEntrada } from "./fiscal-pe/entrada-motor";
import { calcularItem, type ContextoCalculo, type MvaRow } from "./motor-calculo";
import type { LogicaDoItem, VinculoNcmCalculo } from "./resolver-calculo-item";

// ── Nota de teste ───────────────────────────────────────────────────
interface ItemTeste {
  ncm: string;
  vProd: number;
  qCom: number;
  vICMS: number;
  pICMS?: number;
  xProd?: string;
  infAdProd?: string;
  pICMSST?: number;
  vICMSST?: number;
}
const xmlNota = (
  itens: ItemTeste[],
  { pesoB = 0, data = "2026-10-01", uf = "SP", crt = 3 } = {},
) => {
  const soma = (k: "vProd" | "vICMS") => itens.reduce((s, i) => s + i[k], 0);
  const dets = itens
    .map(
      (it, k) =>
        `<det nItem="${k + 1}"><prod><xProd>${it.xProd ?? `PRODUTO ${k + 1}`}</xProd><NCM>${it.ncm}</NCM><CFOP>6102</CFOP><qCom>${it.qCom}</qCom><vProd>${it.vProd}</vProd></prod>${it.infAdProd ? `<infAdProd>${it.infAdProd}</infAdProd>` : ""}<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><pICMS>${it.pICMS ?? 12}</pICMS><vICMS>${it.vICMS}</vICMS>${it.vICMSST ? `<pICMSST>${it.pICMSST}</pICMSST><vICMSST>${it.vICMSST}</vICMSST>` : ""}</ICMS00></ICMS></imposto></det>`,
    )
    .join("");
  return `<NFe><infNFe Id="NFe${"1".repeat(44)}"><ide><nNF>77</nNF><dhEmi>${data}T09:00:00-03:00</dhEmi></ide><emit><CNPJ>11111111000111</CNPJ><xNome>FORNECEDOR</xNome><enderEmit><UF>${uf}</UF></enderEmit><CRT>${crt}</CRT></emit><dest><CNPJ>22222222000122</CNPJ></dest>${dets}<total><ICMSTot><vProd>${soma("vProd")}</vProd><vICMS>${soma("vICMS")}</vICMS><vNF>${soma("vProd")}</vNF></ICMSTot></total><transp><vol><pesoB>${pesoB}</pesoB></vol></transp></infNFe></NFe>`;
};
const nota = (...args: Parameters<typeof xmlNota>): NotaXML => {
  const n = parseXMLNFe(xmlNota(...args));
  if (!n) throw new Error("XML inválido");
  return n;
};

// ── Cadastro de teste ───────────────────────────────────────────────
const AT01 = LOGICAS_PRE_CADASTRADAS.find((l) => l.codigo === "AT-01")!;
const LOGICAS: LogicaDoItem[] = [
  {
    id: "antecipado",
    nome: "ICMS Antecipado",
    ativa: true,
    formula_codigo: "ICMS_ANTECIPADO",
    parametros: {},
    fluxo: [],
  },
  {
    id: "uso",
    nome: "Uso e Consumo",
    ativa: true,
    formula_codigo: "USO_E_CONSUMO",
    parametros: {},
    fluxo: [],
  },
  {
    id: "peso",
    nome: "ST por peso",
    ativa: true,
    formula_codigo: "ST_PESO_LEGISLACAO",
    parametros: { aliquota_interna: 20.5 },
    fluxo: [],
  },
  {
    id: "st",
    nome: "ST destinatário",
    ativa: true,
    formula_codigo: "ST_DESTINATARIO",
    parametros: {},
    fluxo: [],
  },
  {
    id: "at01",
    nome: AT01.nome,
    ativa: true,
    formula_codigo: "FLUXO_VISUAL",
    parametros: {},
    fluxo: AT01.fluxo,
  },
  {
    id: "inativa",
    nome: "Antiga",
    ativa: false,
    formula_codigo: "ICMS_ANTECIPADO",
    parametros: {},
    fluxo: [],
  },
];
const CAMPOS: CampoXmlDef[] = CAMPOS_PRE_CADASTRADOS.map((c) => ({
  id: c.codigo,
  codigo: c.codigo,
  label: c.label,
  descricao: null,
  escopo: "nota",
  tipo: "moeda",
  estrategia: "caminho",
  caminho: c.caminho,
  origem_texto: null,
  padrao_regex: null,
  grupo_captura: null,
  agregacao: null,
  campo_fallback_id: null,
  xml_amostra_path: null,
  valor_esperado: null,
  sistema: true,
  ativo: true,
  ordem: c.ordem,
}));
const MVA: MvaRow = {
  ncm: "4011",
  mva_original: 42,
  mva_ajustada_4: null,
  mva_ajustada_7: null,
  mva_ajustada_12: null,
  vigencia_inicio: "2020-01-01",
  vigencia_fim: null,
  base_legal: null,
};
const PERFIL: PerfilEntrada = {
  regime: "Lucro Real",
  aliquota_interna_default: 20.5,
  flags: { tipo_empresa: "Varejista" },
};

let seq = 0;
const vinculo = (
  ncm: string,
  logica: string | null,
  extra: Partial<VinculoNcmCalculo> = {},
): VinculoNcmCalculo => ({
  id: `v${++seq}`,
  empresa_id: "empresa-a",
  ncm,
  status: logica ? "CLASSIFICADO" : "SEM_COBRANCA",
  logica_calculo_id: logica,
  parametros: {},
  fundamento: logica ? null : "Isenção (teste)",
  vigencia_inicio: "2026-01-01",
  vigencia_fim: null,
  ...extra,
});
const dados = (
  vinculos: VinculoNcmCalculo[],
  porEmpresa?: Record<string, VinculoNcmCalculo[]>,
): DadosCalculoPorItem => ({
  logicas: LOGICAS,
  camposXml: CAMPOS,
  mvas: [MVA],
  aliquotasInternas: [],
  vinculosPorEmpresa: porEmpresa ?? { "empresa-a": vinculos },
});
const CTX: ContextoDaNota = { empresaId: "empresa-a", perfil: PERFIL };
const ENTRADA: ContextoEntrada = {
  data_referencia: "2026-10-01",
  uf_origem: "SP",
  perfil: PERFIL,
  aliquotas_internas: [],
};

// ── Testes ──────────────────────────────────────────────────────────
describe("calcularNotaPorItem", () => {
  it("nota inteira em ICMS Antecipado dá o mesmo valor do motor oficial por nota", () => {
    const n = nota([
      { ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 },
      { ncm: "39269090", vProd: 500, qCom: 2, vICMS: 60 },
    ]);
    const m = calcularNotaPorItem(
      n,
      dados([vinculo("8507", "antecipado"), vinculo("39269090", "antecipado")]),
      CTX,
    );
    const antes = calcularPorIcmsAntecipado(n, { aliquota_interna: 0 }, ENTRADA);
    expect(m.suportado).toBe(true);
    expect(m.icmsAntecipado).toBe(antes.icmsAntecipado);
    expect(m.formulaCodigo).toBe("ICMS_ANTECIPADO");
    expect(m.itensCalculo?.map((i) => [i.numero, i.ncmCasado, i.logica_calculo_id])).toEqual([
      [1, "8507", "antecipado"],
      [2, "39269090", "antecipado"],
    ]);
    expect(m.itensCalculo!.reduce((s, i) => s + i.valor, 0)).toBeCloseTo(m.icmsAntecipado, 2);
  });

  it("NCM sem vínculo deixa a nota inteira pendente e lista os NCMs", () => {
    const n = nota([
      { ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 },
      { ncm: "39269090", vProd: 500, qCom: 1, vICMS: 60, xProd: "PECA" },
      { ncm: "40111000", vProd: 300, qCom: 1, vICMS: 36, xProd: "PNEU" },
    ]);
    const m = calcularNotaPorItem(n, dados([vinculo("8507", "antecipado")]), CTX);
    expect(m.suportado).toBe(false);
    expect(m.icmsAntecipado).toBe(0);
    expect(m.motivoNaoSuportado).toBe(
      "NCMs 39269090, 40111000 não classificados para esta empresa",
    );
    expect(m.ncmsPendentes).toEqual([
      { ncm: "39269090", descricao: "PECA" },
      { ncm: "40111000", descricao: "PNEU" },
    ]);
    expect(m.itensCalculo).toBeUndefined();
  });

  it("A_CLASSIFICAR também deixa pendente", () => {
    const n = nota([{ ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 }]);
    const m = calcularNotaPorItem(
      n,
      dados([vinculo("85071010", null, { status: "A_CLASSIFICAR", fundamento: null })]),
      CTX,
    );
    expect(m.motivoNaoSuportado).toBe("NCM 85071010 não classificado para esta empresa");
  });

  it("lógica inativa deixa pendente", () => {
    const n = nota([{ ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 }]);
    const m = calcularNotaPorItem(n, dados([vinculo("85071010", "inativa")]), CTX);
    expect(m.suportado).toBe(false);
    expect(m.motivoNaoSuportado).toContain("inativa");
  });

  it("empresa destinatária não identificada deixa pendente", () => {
    const n = nota([{ ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 }]);
    const m = calcularNotaPorItem(n, dados([]), {
      empresaId: null,
      perfil: null,
      motivo: "Cadastre a empresa destinatária da nota",
    });
    expect(m.motivoNaoSuportado).toBe("Cadastre a empresa destinatária da nota");
  });

  it("SEM_COBRANCA soma zero e registra o fundamento", () => {
    const n = nota([
      { ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 },
      { ncm: "39269090", vProd: 500, qCom: 1, vICMS: 60 },
    ]);
    const m = calcularNotaPorItem(
      n,
      dados([vinculo("85071010", "antecipado"), vinculo("39269090", null)]),
      CTX,
    );
    const soItem1 = calcularPorIcmsAntecipado(
      { ...n, itens: [n.itens![0]], pICMSUFDest: undefined },
      { aliquota_interna: 0 },
      ENTRADA,
    );
    expect(m.icmsAntecipado).toBe(soItem1.icmsAntecipado);
    expect(m.formulaCodigo).toBe("POR_ITEM");
    expect(m.itensCalculo?.[1]).toMatchObject({
      tipo: "SEM_COBRANCA",
      valor: 0,
      fundamento: "Isenção (teste)",
    });
  });

  it("ST por peso na nota inteira dá o mesmo resultado de antes", () => {
    const n = nota(
      [
        { ncm: "85071010", vProd: 1000, qCom: 10, vICMS: 120, infAdProd: "#14,2KG#" },
        { ncm: "85071020", vProd: 800, qCom: 5, vICMS: 96 },
      ],
      { pesoB: 220 },
    );
    const vinc = [
      vinculo("85071010", "peso", { parametros: { legislacao_valor: 12 } }),
      vinculo("85071020", "peso", { parametros: { legislacao_valor: 9.5 } }),
    ];
    const m = calcularNotaPorItem(n, dados(vinc), CTX);
    const antes = calcularPorLogicaSTPeso(
      n,
      { aliquota_interna: 20.5 },
      new Map([
        ["85071010", 12],
        ["85071020", 9.5],
      ]),
    );
    expect(m.icmsAntecipado).toBe(antes.icmsAntecipado);
    expect(m.pesoLegis).toEqual(antes.pesoLegis);
    expect(m.itensCalculo!.reduce((s, i) => s + i.valor, 0)).toBeCloseTo(antes.icmsAntecipado, 6);
  });

  it("ST por peso abate o ICMS destacado no grupo, não item a item", () => {
    // Item 1 tem crédito maior que o débito: item a item daria max(0, 615 − 700) + 615 = 615.
    const n = nota(
      [
        { ncm: "85071010", vProd: 100, qCom: 1, vICMS: 700, infAdProd: "#10KG#" },
        { ncm: "85071020", vProd: 100, qCom: 1, vICMS: 0, infAdProd: "#10KG#" },
        { ncm: "39269090", vProd: 100, qCom: 1, vICMS: 12 },
      ],
      { pesoB: 30 },
    );
    const vinc = [
      vinculo("8507", "peso", { parametros: { legislacao_valor: 300 } }),
      vinculo("39269090", null),
    ];
    const m = calcularNotaPorItem(n, dados(vinc), CTX);
    // Grupo: BC = (10 + 10) kg × 300 = 6.000; ICMS = 6.000 × 20,5% − (700 + 0) = 530
    expect(m.icmsAntecipado).toBeCloseTo(530, 6);
  });

  it("ST por peso sem R$/kg no vínculo fica pendente", () => {
    const n = nota([{ ncm: "85071010", vProd: 100, qCom: 1, vICMS: 12 }], { pesoB: 10 });
    const m = calcularNotaPorItem(n, dados([vinculo("85071010", "peso")]), CTX);
    expect(m.suportado).toBe(false);
    expect(m.motivoNaoSuportado).toContain("legislação (R$/kg)");
  });

  it("fluxograma roda na mini-nota de cada item e soma", () => {
    const itens = [
      { ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 },
      { ncm: "39269090", vProd: 400, qCom: 1, vICMS: 48 },
    ];
    const m = calcularNotaPorItem(
      nota(itens),
      dados([vinculo("8507", "at01"), vinculo("3926", "at01")]),
      CTX,
    );
    const doItem = (it: (typeof itens)[number]) =>
      avaliarFluxoDetalhado(AT01.fluxo, {
        valor_produtos: it.vProd,
        valor_ipi: 0,
        valor_frete: 0,
        valor_seguro: 0,
        valor_outros: 0,
        valor_desconto: 0,
        icms_destacado: it.vICMS,
        valor_total_nf: it.vProd,
      }).resultado;
    expect(m.suportado).toBe(true);
    expect(m.formulaCodigo).toBe("FLUXO_VISUAL");
    expect(m.icmsAntecipado).toBeCloseTo(doItem(itens[0]) + doItem(itens[1]), 6);
  });

  it("fluxograma do vínculo substitui o da lógica", () => {
    const outro = LOGICAS_PRE_CADASTRADAS.find((l) => l.codigo === "AT-02")!;
    const it = { ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 };
    const m = calcularNotaPorItem(
      nota([it]),
      dados([vinculo("85071010", "at01", { parametros: { fluxo: outro.fluxo } })]),
      CTX,
    );
    const esperado = avaliarFluxoDetalhado(outro.fluxo, {
      valor_produtos: 1000,
      valor_ipi: 0,
      valor_frete: 0,
      valor_seguro: 0,
      valor_outros: 0,
      valor_desconto: 0,
      icms_destacado: 120,
      valor_total_nf: 1000,
    }).resultado;
    expect(m.icmsAntecipado).toBeCloseTo(esperado, 6);
  });

  it("ST pago pelo destinatário usa a mesma implementação do motor do servidor", () => {
    const it = { ncm: "40111000", vProd: 1000, qCom: 4, vICMS: 120 };
    const n = nota([it]);
    const m = calcularNotaPorItem(n, dados([vinculo("4011", "st")]), CTX);
    const ctx: ContextoCalculo = {
      data_referencia: "2026-10-01",
      uf_origem: "SP",
      uf_destino: "PE",
      perfil: PERFIL,
      regras: [],
      aliquotas_internas: [],
      mvas: [MVA],
      pautas: [],
      excecoes: [],
      creditos_sn: [],
      ncms_regimes: [
        { ncm: "4011", regime: "ST", vigencia_inicio: "2020-01-01", vigencia_fim: null },
      ],
    };
    const servidor = calcularItem(
      {
        ...n.itens![0].entradaFiscal!,
        numero_item: 1,
        ncm: it.ncm,
        cfop: "6102",
        quantidade: 4,
        valor_unitario: 250,
      },
      ctx,
    );
    expect(m.suportado).toBe(true);
    expect(m.icmsAntecipado).toBe(servidor.icms_calculado_item);
    expect(m.icmsAntecipado).toBeGreaterThan(0);
  });

  it("mesmo NCM em duas empresas usa a lógica de cada uma", () => {
    const n = nota([{ ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 }]);
    const d = dados([], {
      "empresa-a": [vinculo("85071010", "antecipado")],
      "empresa-b": [vinculo("85071010", "at01", { empresa_id: "empresa-b" })],
    });
    const a = calcularNotaPorItem(n, d, CTX);
    const b = calcularNotaPorItem(n, d, { empresaId: "empresa-b", perfil: PERFIL });
    expect(a.formulaCodigo).toBe("ICMS_ANTECIPADO");
    expect(b.formulaCodigo).toBe("FLUXO_VISUAL");
    expect(a.icmsAntecipado).not.toBe(b.icmsAntecipado);
  });
});

describe("conferência e recálculo", () => {
  it("dão o mesmo resultado para a mesma nota", () => {
    const xml = xmlNota(
      [
        { ncm: "85071010", vProd: 1000, qCom: 10, vICMS: 120, infAdProd: "#14KG#" },
        { ncm: "39269090", vProd: 400, qCom: 1, vICMS: 48 },
        { ncm: "40111000", vProd: 300, qCom: 2, vICMS: 36 },
        { ncm: "96039000", vProd: 50, qCom: 1, vICMS: 6 },
      ],
      { pesoB: 150 },
    );
    const d = dados([
      vinculo("8507", "peso", { parametros: { legislacao_valor: 10 } }),
      vinculo("3926", "at01"),
      vinculo("40111000", "antecipado"),
      vinculo("9603", null),
    ]);
    // Recálculo no servidor: XML guardado + dados carregados no servidor.
    const servidor = calcularNotaPorItem(parseXMLNFe(xml)!, d, CTX);
    // Conferência na tela: XML enviado pelo usuário + dados recebidos do servidor em JSON.
    const recebido = JSON.parse(JSON.stringify({ dados: d, contextos: { ["1".repeat(44)]: CTX } }));
    const extrato: ExtratoSefaz = {
      razaoSocial: "EMPRESA A",
      inscricaoEstadual: "1",
      periodoFiscal: "10/2026",
      numeroExtrato: "1",
      dataVencimento: "",
      icmsARecolher: 0,
      notas: [
        {
          registro: "1",
          nNF: "77",
          uf: "SP",
          vNF: 1750,
          icmsDevido: 500,
          cnpjEmitente: "11111111000111",
        },
      ],
    };
    const tela = conferir(extrato, [parseXMLNFe(xml)!], recebido).notasConferidas[0];

    expect(servidor.suportado).toBe(true);
    expect(tela.icmsCalculado).toBe(servidor.icmsAntecipado);
    expect(JSON.parse(JSON.stringify(tela.memoria))).toEqual(JSON.parse(JSON.stringify(servidor)));
    expect(servidor.itensCalculo?.map((i) => i.logica_calculo_id)).toEqual([
      "peso",
      "at01",
      "antecipado",
      null,
    ]);
  });
});

describe("calcularNotaComoUsoConsumo", () => {
  it("nota marcada como uso e consumo usa a fórmula de Uso e Consumo", () => {
    const n = nota([{ ncm: "85071010", vProd: 1000, qCom: 1, vICMS: 120 }]);
    const m = calcularNotaComoUsoConsumo(n, dados([vinculo("8507", "antecipado")]), CTX);
    const esperado = calcularPorUsoConsumo(n, { difal_percentual: 0 }, ENTRADA);
    expect(m.formulaCodigo).toBe("USO_E_CONSUMO");
    expect(m.suportado).toBe(true);
    expect(m.icmsAntecipado).toBe(esperado.icmsAntecipado);
    const antecipado = calcularNotaPorItem(n, dados([vinculo("8507", "antecipado")]), CTX);
    expect(m.icmsAntecipado).not.toBe(antecipado.icmsAntecipado);
  });

  it("ST usa a MVA e a alíquota interna informadas no NCM da empresa (extrato Favorita 11/2026)", () => {
    const n = nota(
      [
        { ncm: "21069090", vProd: 452.7, qCom: 300, vICMS: 31.7, pICMS: 7 },
        { ncm: "22089000", vProd: 54, qCom: 60, vICMS: 3.78, pICMS: 7 },
      ],
      { uf: "RS", data: "2026-11-05" },
    );
    const m = calcularNotaPorItem(
      n,
      dados([
        vinculo("21069090", "st", { parametros: { mva: 70, aliquota_interna: 20.5 } }),
        vinculo("22089000", "st", { parametros: { mva: 64.39, aliquota_interna: 27 } }),
      ]),
      CTX,
    );
    expect(m.suportado).toBe(true);
    const valores = m.itensCalculo?.map((i) => i.valor) ?? [];
    // Extrato: 452,70 × 1,70 × 20,5% − 31,70 = 126,07 (crédito pela alíquota: 31,69 → 126,08)
    expect(Math.abs((valores[0] ?? 0) - 126.07)).toBeLessThanOrEqual(0.011);
    // Extrato: 54,00 × 1,6439 × 27% − 3,78 = 20,19
    expect(valores[1]).toBe(20.19);
  });

  describe("MVA por origem (autopeças: montadora × demais fornecedores)", () => {
    const AUTOPECAS = {
      mva_por_origem: {
        demais: { "4": 107.43, "7": 100.95, "12": 90.15 },
        montadora: { "4": 64.9, "7": 59.75, "12": 51.16 },
      },
      aliquota_interna: 20.5,
    };
    const ctxCom = (montadoras: unknown[]): ContextoDaNota => ({
      empresaId: "empresa-a",
      perfil: { ...PERFIL, flags: { ...PERFIL.flags, montadoras } },
    });
    const n7 = () => nota([{ ncm: "87089990", vProd: 1000, qCom: 1, vICMS: 70, pICMS: 7 }]);
    const n12 = () => nota([{ ncm: "87089990", vProd: 1000, qCom: 1, vICMS: 120, pICMS: 12 }], { uf: "BA" });
    const d = () => dados([vinculo("8708", "st", { parametros: AUTOPECAS })]);

    it("fornecedor comum usa a MVA dos demais pela alíquota interestadual", () => {
      const m = calcularNotaPorItem(n7(), d(), ctxCom([]));
      expect(m.suportado).toBe(true);
      // 1000 × 2,0095 × 20,5% − 70 = 341,95
      expect(m.icmsAntecipado).toBe(341.95);
      const m12 = calcularNotaPorItem(n12(), d(), ctxCom([]));
      // 1000 × 1,9015 × 20,5% − 120 = 269,81
      expect(m12.icmsAntecipado).toBe(269.81);
    });

    it("emitente cadastrado como montadora (qualquer filial) usa a MVA de montadora", () => {
      const m = calcularNotaPorItem(n7(), d(), ctxCom([{ cnpj_raiz: "11111111", nome: "MONTADORA X" }]));
      // 1000 × 1,5975 × 20,5% − 70 = 257,49
      expect(m.icmsAntecipado).toBe(257.49);
      expect(m.trace?.some((p) => p.passo.includes("MVA de montadora"))).toBe(true);
    });

    it("o ajuste manual recalcula como montadora ou como demais sem mudar o cadastro", () => {
      expect(calcularNotaComOrigem(n7(), d(), ctxCom([]), "MONTADORA").icmsAntecipado).toBe(257.49);
      const cadastrada = ctxCom([{ cnpj_raiz: "11111111", nome: "X" }]);
      expect(calcularNotaComOrigem(n7(), d(), cadastrada, "DEMAIS").icmsAntecipado).toBe(341.95);
    });

    it("montadora sem MVA para a alíquota deixa a nota pendente", () => {
      const parcial = { mva_por_origem: { demais: AUTOPECAS.mva_por_origem.demais, montadora: { "4": 64.9 } } };
      const m = calcularNotaPorItem(
        n7(),
        dados([vinculo("8708", "st", { parametros: parcial })]),
        ctxCom([{ cnpj_raiz: "11111111", nome: "X" }]),
      );
      expect(m.suportado).toBe(false);
      expect(m.motivoNaoSuportado).toContain("montadora");
    });
  });
});

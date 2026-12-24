import { describe, expect, it } from "vitest";
import {
  agruparPorNcm,
  planejarCopia,
  resumoParametros,
  sugestoesPorNcm,
  totaisPorNcm,
  type VinculoLinha,
} from "./empresa-ncm-calculo";
import type { LogicaDoItem } from "./resolver-calculo-item";

let seq = 0;
const linha = (v: Partial<VinculoLinha> & Pick<VinculoLinha, "ncm">): VinculoLinha => ({
  id: `v${++seq}`,
  empresa_id: "a",
  status: "CLASSIFICADO",
  logica_calculo_id: "l1",
  parametros: {},
  fundamento: null,
  vigencia_inicio: "2026-01-01",
  vigencia_fim: null,
  descricao_produto: null,
  origem: "MANUAL",
  created_at: "2026-01-01T00:00:00Z",
  ...v,
});
const LOGICAS: LogicaDoItem[] = [
  {
    id: "l1",
    nome: "Antecipado",
    ativa: true,
    formula_codigo: "ICMS_ANTECIPADO",
    parametros: {},
    fluxo: [],
  },
  {
    id: "l2",
    nome: "Uso e consumo",
    ativa: true,
    formula_codigo: "USO_E_CONSUMO",
    parametros: {},
    fluxo: [],
  },
  {
    id: "l3",
    nome: "Inativa",
    ativa: false,
    formula_codigo: "USO_E_CONSUMO",
    parametros: {},
    fluxo: [],
  },
];

describe("agruparPorNcm", () => {
  it("mostra o vínculo vigente e guarda o histórico do mais novo ao mais antigo", () => {
    const antiga = linha({ ncm: "85071010", vigencia_fim: "2026-05-31" });
    const nova = linha({ ncm: "85071010", vigencia_inicio: "2026-06-01", logica_calculo_id: "l2" });
    const [g] = agruparPorNcm([antiga, nova], "2026-07-01");
    expect(g.atual.id).toBe(nova.id);
    expect(g.historico.map((h) => h.id)).toEqual([nova.id, antiga.id]);
  });
  it("sem vigente hoje, mostra a linha mais recente", () => {
    const encerrada = linha({ ncm: "85071010", vigencia_fim: "2026-02-01" });
    expect(agruparPorNcm([encerrada], "2026-07-01")[0].atual.id).toBe(encerrada.id);
  });
});

describe("resumoParametros", () => {
  it("resume R$/kg, MVA e fundamento", () => {
    expect(resumoParametros(linha({ ncm: "8507", parametros: { legislacao_valor: 12.5 } }))).toBe(
      "12,50 R$/kg",
    );
    expect(resumoParametros(linha({ ncm: "4011", parametros: { mva: 42 } }))).toBe("MVA 42,00%");
    expect(
      resumoParametros(
        linha({
          ncm: "8708",
          parametros: {
            mva_por_origem: { demais: { "4": 107.43, "7": 100.95, "12": 90.15 }, montadora: { "4": 64.9, "7": 59.75, "12": 51.16 } },
          },
        }),
      ),
    ).toBe("MVA 4/7/12%: Demais: 107,43 / 100,95 / 90,15 · Montadora: 64,9 / 59,75 / 51,16");
    expect(
      resumoParametros(
        linha({
          ncm: "9603",
          status: "SEM_COBRANCA",
          logica_calculo_id: null,
          fundamento: "Isento",
        }),
      ),
    ).toBe("Isento");
  });
});

describe("totaisPorNcm", () => {
  it("conta cada item no NCM ou prefixo mais específico", () => {
    const itens = [
      { ncm: "85071010", nota_fiscal_id: "n1", valor_total_item: 100 },
      { ncm: "85071010", nota_fiscal_id: "n1", valor_total_item: 50 },
      { ncm: "85079000", nota_fiscal_id: "n2", valor_total_item: 30 },
      { ncm: "39269090", nota_fiscal_id: "n2", valor_total_item: 10 },
    ];
    const t = totaisPorNcm(itens, ["8507", "85071010"]);
    expect(t.get("85071010")).toEqual({ notas: 1, valorProdutos: 150 });
    expect(t.get("8507")).toEqual({ notas: 1, valorProdutos: 30 });
    expect(t.has("39269090")).toBe(false);
  });
});

describe("sugestoesPorNcm", () => {
  it("sugere a lógica mais usada em outras empresas, só com vínculo em vigor e lógica ativa", () => {
    const s = sugestoesPorNcm(
      [
        linha({ ncm: "85071010", empresa_id: "b", logica_calculo_id: "l2" }),
        linha({ ncm: "85071010", empresa_id: "c", logica_calculo_id: "l2" }),
        linha({ ncm: "85071010", empresa_id: "d", logica_calculo_id: "l1" }),
        linha({
          ncm: "39269090",
          empresa_id: "b",
          logica_calculo_id: "l1",
          vigencia_fim: "2026-03-01",
        }),
        linha({ ncm: "40111000", empresa_id: "b", logica_calculo_id: "l3" }),
      ],
      LOGICAS,
    );
    expect(s.get("85071010")).toMatchObject({
      logicaId: "l2",
      logicaNome: "Uso e consumo",
      empresas: 2,
    });
    expect(s.has("39269090")).toBe(false);
    expect(s.has("40111000")).toBe(false);
  });
});

describe("planejarCopia", () => {
  const hoje = "2026-07-01";
  it("cria o que falta, classifica o pendente e nunca sobrescreve", () => {
    const origem = [
      linha({ ncm: "11111111" }),
      linha({
        ncm: "22222222",
        status: "SEM_COBRANCA",
        logica_calculo_id: null,
        fundamento: "Isento",
      }),
      linha({ ncm: "33333333" }),
      linha({ ncm: "44444444", status: "A_CLASSIFICAR", logica_calculo_id: null }),
      linha({ ncm: "55555555", vigencia_fim: "2026-02-01" }),
    ];
    const pendente = linha({
      ncm: "22222222",
      empresa_id: "dest",
      status: "A_CLASSIFICAR",
      logica_calculo_id: null,
    });
    const destino = [
      pendente,
      linha({ ncm: "33333333", empresa_id: "dest", logica_calculo_id: "l2" }),
    ];
    const plano = planejarCopia(origem, destino, hoje);
    expect(plano.map((p) => [p.origem.ncm, p.acao, p.destinoId])).toEqual([
      ["11111111", "CRIAR", undefined],
      ["22222222", "CLASSIFICAR_PENDENTE", pendente.id],
      ["33333333", "IGNORAR", undefined],
    ]);
  });
  it("NCM pendente com histórico no destino não é tocado", () => {
    const destino = [
      linha({ ncm: "11111111", empresa_id: "dest", vigencia_fim: "2026-03-31" }),
      linha({
        ncm: "11111111",
        empresa_id: "dest",
        status: "A_CLASSIFICAR",
        logica_calculo_id: null,
        vigencia_inicio: "2026-04-01",
      }),
    ];
    expect(planejarCopia([linha({ ncm: "11111111" })], destino, hoje)[0].acao).toBe("IGNORAR");
  });
});

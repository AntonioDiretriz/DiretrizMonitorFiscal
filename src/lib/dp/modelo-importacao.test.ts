import { describe, expect, it } from "vitest";
import {
  ajustarModelo, aplicarModelo, detectarCabecalho, linhasDaAba, lerCodigo, lerValor, letraColuna, modeloParaSalvar, modeloSalvo,
  paraPlanilhaLida, problemasDoModelo, sugerirModelo, type AbaPlanilha,
} from "./modelo-importacao";

// Recorte da planilha de rateio de VR de um cliente: títulos no topo, cabeçalho na linha 5,
// linha de taxa sem matrícula, total e legenda no fim.
const matriz: AbaPlanilha = {
  nome: "MATRIZ",
  linhas: [
    ["CAIXA PRÉ-PAGO"], ["CNPJ: 11.811.189/0001-19"], ["RATEIO VOLKS CAXANGÁ"], [],
    ["NOME", "MATRICULA ", "FUNÇÃO", " VALOR DIA ", "DIAS", " TOTAL ", "SETOR"],
    ["taxa emissão cartão", "", "", "", "", 12, "VEICULOS NOVOS"],
    ["ADMILSON GOMES", 186, "VENDEDOR", 21, 19, 399, "PEÇAS"],
    ["ALBENIS BEZERRA", "427", "CONSULTOR", 21, 19, " R$ 1,034.00 ", "VEICULOS"],
    ["ANA PAULA", "", "RECEPCIONISTA", 21, 0, 0, "VEICULOS"],
    [],
    ["TOTAL", "", "", "", "", 1445],
    ["", "", "LEGENDA", "DIAS ÚTEIS"],
  ],
};
// Outra aba do mesmo arquivo: colunas em outra ordem e cabeçalho na linha 7.
const corretora: AbaPlanilha = {
  nome: "CORRETORA",
  linhas: [
    ["SODEXO"], [], [], [], ["RATEIO CORRETORA"], [],
    ["MATRICULA ", "NOME", "FUNÇÃO", " TOTAL "],
    [14, "FABIANA KELLI", "AUXILIAR", "R$ 1.034,00"],
    [15, "LILIANE MARIA", "AUXILIAR", 1034],
    ["", "", "TOTAL DO SODEXO", 2068],
  ],
};

describe("leitura de valores e códigos", () => {
  it("entende número, real brasileiro e formato americano", () => {
    expect(lerValor(399)).toBe(399);
    expect(lerValor(" R$ 1,034.00 ")).toBe(1034);
    expect(lerValor("R$ 1.034,00")).toBe(1034);
    expect(lerValor("1.034")).toBe(1034);
    expect(lerValor("21,5")).toBe(21.5);
    expect(lerValor("12.50")).toBe(12.5);
    expect(lerValor("R$ -   ")).toBeNull();
    expect(lerValor("abc")).toBeNull();
    expect(lerValor("")).toBeNull();
    expect(lerCodigo(186)).toBe("186");
    expect(lerCodigo(" 0427 ")).toBe("0427");
  });
  it("letra da coluna", () => {
    expect([0, 1, 25, 26, 27].map(letraColuna)).toEqual(["A", "B", "Z", "AA", "AB"]);
  });
});

describe("regra de colunas", () => {
  it("acha o cabeçalho e sugere código, nome e, no VR, o total", () => {
    expect(detectarCabecalho(matriz.linhas)).toBe(5);
    const m = sugerirModelo(matriz, "vr");
    const usadas = m.colunas.filter((c) => c.papel !== "ignorar").map((c) => [c.indice, c.papel, c.rubricaCodigo]);
    expect(usadas).toEqual([[0, "nome", undefined], [1, "codigo", undefined], [5, "rubrica", "0253"]]);
    expect(problemasDoModelo(m)).toEqual([]);
    expect(problemasDoModelo(sugerirModelo(matriz, "variaveis"))).toContain("Marque pelo menos uma coluna de valor (rubrica).");
  });

  it("importa só funcionários e explica o que ficou de fora", () => {
    const r = aplicarModelo(matriz, sugerirModelo(matriz, "vr"));
    expect(r.funcionarios.map((f) => [f.linha, f.codigo, f.nome, f.valores[0]])).toEqual([
      [7, "186", "ADMILSON GOMES", 399],
      [8, "427", "ALBENIS BEZERRA", 1034],
    ]);
    expect(r.pulados.map((p) => [p.linha, p.motivo])).toEqual([[6, "sem código"], [9, "sem código"], [11, "linha de total"], [12, "sem nome"]]);
    expect(r.rubricas).toEqual([{ nome: "VALE REFEIÇÃO", codigo: "0253" }]);
  });

  it("pode trazer quem está sem código, e o valor zero fica vazio", () => {
    const r = aplicarModelo(matriz, { ...sugerirModelo(matriz, "vr"), pularSemCodigo: false });
    expect(r.funcionarios.find((f) => f.nome === "ANA PAULA")).toMatchObject({ codigo: "", valores: [null] });
  });

  it("a regra salva vale na aba com colunas em outra ordem e cabeçalho em outra linha", () => {
    const salvo = modeloSalvo(JSON.parse(JSON.stringify({ ...modeloParaSalvar(sugerirModelo(matriz, "vr")) })));
    expect(salvo.colunas).toHaveLength(3); // só as colunas usadas são guardadas
    const { modelo, naoAchadas } = ajustarModelo(corretora, salvo);
    expect(naoAchadas).toEqual([]);
    expect(modelo.linhaCabecalho).toBe(7);
    const r = aplicarModelo(corretora, modelo);
    expect(r.funcionarios.map((f) => [f.codigo, f.nome, f.valores[0]])).toEqual([["14", "FABIANA KELLI", 1034], ["15", "LILIANE MARIA", 1034]]);
  });

  it("avisa a coluna da regra que sumiu da planilha", () => {
    const salvo = modeloSalvo(modeloParaSalvar(sugerirModelo(matriz, "vr")));
    const semTotal: AbaPlanilha = { nome: "X", linhas: [["NOME", "MATRICULA", "VALOR"], ["JOAO", 1, 10]] };
    expect(ajustarModelo(semTotal, salvo).naoAchadas).toEqual(["TOTAL"]);
  });

  it("pede o que falta na regra", () => {
    const m = sugerirModelo(matriz, "variaveis");
    m.colunas[3] = { ...m.colunas[3], papel: "rubrica", rubricaNome: "COMISSÃO", rubricaCodigo: "" };
    expect(problemasDoModelo(m)).toEqual(["Informe o código da rubrica no Domínio para a coluna VALOR DIA."]);
    m.colunas[0] = { ...m.colunas[0], papel: "ignorar" };
    expect(problemasDoModelo(m)[0]).toBe("Marque a coluna com o nome do funcionário.");
  });

  it("converte para a criação da competência, sem as linhas desmarcadas", () => {
    const r = aplicarModelo(matriz, sugerirModelo(matriz, "vr"));
    const p = paraPlanilhaLida(r, new Set([8]));
    expect(p.funcionarios).toEqual([{ tipo_calculo: "11", codigo: "186", nome: "ADMILSON GOMES", valores: [399] }]);
    expect(p.rubricas).toEqual([{ nome: "VALE REFEIÇÃO", codigo: "0253" }]);
  });
});

describe("leitura da aba", () => {
  it("corta as colunas vazias do fim mesmo quando a planilha declara milhares", async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet([["NOME", "MATRICULA", "TOTAL"], ["JOAO", 1, 10]]);
    ws["!ref"] = "A1:UBR102"; // como na planilha real do cliente
    const linhas = linhasDaAba(ws);
    expect(linhas[0]).toEqual(["NOME", "MATRICULA", "TOTAL"]);
    expect(Math.max(...linhas.map((l) => l.length))).toBe(3);
  });
});

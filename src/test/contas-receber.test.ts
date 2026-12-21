import { describe, expect, it } from "vitest";
import {
  acharCabecalho, chaveConta, conciliar, detectarFaturamento, detectarRecebimento, lerData, lerValor,
  chaveRecebimento, montarFaturamento, montarRecebimentos, normalizarNome, separarJaBaixados, separarNovos, situacao, type ContaAberta,
} from "@/lib/financeiro/receber";

describe("leitura de valores e datas", () => {
  it("valores em formatos brasileiros e do Excel", () => {
    expect(lerValor("R$ 1.234,56")).toBe(1234.56);
    expect(lerValor("1.500")).toBe(1500);
    expect(lerValor("850.5")).toBe(850.5);
    expect(lerValor(99.999)).toBe(100);
    expect(lerValor("")).toBeNull();
  });
  it("datas dd/mm/aaaa, ISO e série do Excel", () => {
    expect(lerData("05/01/2027")).toBe("2027-01-05");
    expect(lerData("5/1/27")).toBe("2027-01-05");
    expect(lerData("2027-01-05")).toBe("2027-01-05");
    expect(lerData(46392)).toBe("2027-01-05");
    expect(lerData("31/02/2027")).toBeNull();
  });
  it("nome do cliente sem acento, pontuação e sufixo", () => {
    expect(normalizarNome("Padaria São José Ltda.")).toBe(normalizarNome("PADARIA SAO JOSE"));
  });
});

describe("importação do faturamento", () => {
  const rows = [
    ["RELATÓRIO DE FATURAMENTO - 12/2026"],
    [],
    ["Nº NFS-e", "Tomador", "CNPJ/CPF", "Emissão", "Vencimento", "Valor do Serviço"],
    ["101", "Padaria São José Ltda", "12.345.678/0001-90", "01/12/2026", "10/12/2026", "1.200,00"],
    ["102", "Oficina do Zé", "", "01/12/2026", "", 850],
    ["", "TOTAL", "", "", "", "2.050,00"],
  ];
  it("acha o cabeçalho e as colunas", () => {
    const cab = acharCabecalho(rows);
    expect(cab).toBe(2);
    expect(detectarFaturamento(rows[cab])).toEqual({ numero: 0, cliente: 1, documento: 2, emissao: 3, vencimento: 4, valor: 5 });
  });
  it("monta as contas, usa o vencimento padrão e ignora o total", () => {
    const itens = montarFaturamento(rows, 2, detectarFaturamento(rows[2]), "2026-12-20");
    expect(itens).toEqual([
      { cliente: "Padaria São José Ltda", documento: "12345678000190", numero: "101", emissao: "2026-12-01", vencimento: "2026-12-10", valor: 1200 },
      { cliente: "Oficina do Zé", documento: "", numero: "102", emissao: "2026-12-01", vencimento: "2026-12-20", valor: 850 },
    ]);
  });
  it("chave evita importar a mesma nota duas vezes", () => {
    expect(chaveConta({ cliente: "X", documento: "12.345.678/0001-90", numero: "000101", valor: 1 }))
      .toBe(chaveConta({ cliente: "Y", documento: "12345678000190", numero: "101", valor: 2 }));
  });
});

describe("baixa automática", () => {
  const contas: ContaAberta[] = [
    { id: "a", cliente: "Padaria São José Ltda", documento: "12345678000190", numero: "101", vencimento: "2026-12-10", valor: 1200, valor_recebido: 0 },
    { id: "b", cliente: "Oficina do Zé", documento: null, numero: "102", vencimento: "2026-12-20", valor: 850, valor_recebido: 0 },
    { id: "c", cliente: "Mercado Bom Preço", documento: "11222333000144", numero: null, vencimento: "2026-12-15", valor: 500, valor_recebido: 0 },
    { id: "d", cliente: "Mercado Bom Preço", documento: "11222333000144", numero: null, vencimento: "2027-01-15", valor: 500, valor_recebido: 0 },
  ];
  it("casa por nº, por CNPJ + valor e por nome + valor; o resto fica sem identificação", () => {
    const { baixas, naoIdentificados } = conciliar(contas, [
      { cliente: "", documento: "", numero: "NF 0101", data: "2026-12-09", valor: 1200 },
      { cliente: "MERCADO BOM PRECO", documento: "11.222.333/0001-44", numero: "", data: "2026-12-16", valor: 500 },
      { cliente: "oficina do ze", documento: "", numero: "", data: "2026-12-21", valor: 400 },
      { cliente: "Cliente Desconhecido", documento: "", numero: "", data: "2026-12-21", valor: 99 },
    ]);
    expect(baixas.map((b) => [b.contaId, b.valor, b.quitada])).toEqual([
      ["a", 1200, true],
      ["c", 500, true],   // vencimento mais antigo primeiro
      ["b", 400, false],  // parcial: única conta em aberto do cliente
    ]);
    expect(naoIdentificados.map((n) => n.item.cliente)).toEqual(["Cliente Desconhecido"]);
  });
  it("não baixa a mesma conta duas vezes", () => {
    const { baixas } = conciliar([contas[0]], [
      { cliente: "", documento: "", numero: "101", data: null, valor: 1200 },
      { cliente: "", documento: "", numero: "101", data: null, valor: 1200 },
    ]);
    expect(baixas).toHaveLength(1);
  });
  it("relatório de recebimentos com colunas próprias", () => {
    const rows = [["Data do crédito", "Pagador", "CPF/CNPJ", "Nosso número", "Valor pago"], ["09/12/2026", "Padaria", "12345678000190", "101", "1.200,00"]];
    const m = detectarRecebimento(rows[0]);
    expect(m).toEqual({ data: 0, cliente: 1, documento: 2, numero: 3, valor: 4 });
    expect(montarRecebimentos(rows, 0, m)).toEqual([{ cliente: "Padaria", documento: "12345678000190", numero: "101", data: "2026-12-09", valor: 1200 }]);
  });
  it("situação: vencida quando passou do vencimento sem receber", () => {
    expect(situacao({ status: "aberto", vencimento: "2026-12-10" }, "2026-12-17")).toBe("vencido");
    expect(situacao({ status: "parcial", vencimento: "2026-12-30" }, "2026-12-17")).toBe("parcial");
    expect(situacao({ status: "recebido", vencimento: "2026-12-10" }, "2026-12-17")).toBe("recebido");
  });
});

describe("reimportação", () => {
  const item = (vencimento: string | null, valor = 500) => ({ cliente: "Alfa", documento: "", numero: "10", emissao: null, vencimento, valor });
  const conta = { cliente: "ALFA LTDA", documento: null, numero: "0010", vencimento: "2027-01-10", valor: 500 };
  it("parcela da mesma nota entra; a mesma parcela não", () => {
    const r = separarNovos([item("2027-01-10"), item("2027-02-10")], [conta], null);
    expect(r.novos.map((i) => i.vencimento)).toEqual(["2027-02-10"]);
    expect(r.parcelas).toBe(1);
  });
  it("sem vencimento no relatório, trocar o vencimento padrão não duplica", () =>
    expect(separarNovos([item("2027-01-20")], [conta], "2027-01-20").novos).toEqual([]));

  const rec = { cliente: "Alfa", documento: "", numero: "10", data: "2027-01-05", valor: 200 };
  it("mesmo pagamento parcial não soma duas vezes; pagamento novo entra", () => {
    const ant = [{ k: chaveRecebimento(rec), conta: "a" }];
    const r = separarJaBaixados([rec, { ...rec, data: "2027-01-08" }], ant, new Set(["a"]));
    expect(r.repetidos).toHaveLength(1);
    expect(r.novos.map((i) => i.data)).toEqual(["2027-01-08"]);
    expect(separarJaBaixados([rec, rec], ant, new Set(["a"])).novos).toHaveLength(1);
  });
  it("baixa desfeita pode ser importada de novo", () =>
    expect(separarJaBaixados([rec], [{ k: chaveRecebimento(rec), conta: "a" }], new Set()).novos).toHaveLength(1));
  it("pagamento acima do saldo informa a sobra", () => {
    const r = conciliar([{ id: "a", cliente: "Alfa", documento: null, numero: "10", vencimento: "2027-01-10", valor: 500, valor_recebido: 0 }], [{ ...rec, valor: 530 }]);
    expect(r.baixas[0]).toMatchObject({ valor: 500, quitada: true });
    expect(r.sobras).toMatchObject([{ contaId: "a", valor: 30 }]);
  });
});

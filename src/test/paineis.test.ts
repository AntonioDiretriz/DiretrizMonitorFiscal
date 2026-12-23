import { describe, expect, it } from "vitest";
import { agruparNcm, resumirFaturamento, resumirFinanceiro, type LinhaNcm } from "@/lib/paineis";
import { parseXmlNfe } from "@/lib/xml-parser";

describe("faturamento", () => {
  it("compara só os meses já lançados e só empresas com os dois anos", () => {
    const l = (empresa_id: string, ano: number, mes: number, valor: number) => ({ empresa_id, ano, mes, tipo: "Serviços", valor });
    const r = resumirFaturamento([l("a", 2026, 1, 110), l("a", 2025, 1, 100), l("a", 2025, 2, 900), l("b", 2026, 1, 50), l("c", 2025, 1, 70)], 2026,
      [{ id: "a", razao_social: "A" }, { id: "b", razao_social: "B" }, { id: "c", razao_social: "C" }]);
    expect(r.total).toBe(160);
    expect(r.variacao).toBeCloseTo(0.1);
    expect(r.linhas.map((x) => [x.id, x.anterior, x.variacao === null])).toEqual([["a", 100, false], ["b", 0, true]]);
  });
});

describe("financeiro", () => {
  it("separa prazo, atraso, entradas e saídas", () => {
    const c = (o: object) => ({ cliente: "X", documento: null, competencia: "11/2026", data_vencimento: "2026-12-10", valor: 100, valor_recebido: 0, data_recebimento: null, status: "aberto", ...o });
    const r = resumirFinanceiro([
      c({}), c({ data_vencimento: "2026-10-01", valor_recebido: 40, data_recebimento: "2026-10-05", status: "parcial" }),
      c({ data_vencimento: "2026-12-31" }), c({ status: "recebido", valor_recebido: 100, data_recebimento: "2026-12-02" }),
    ], [
      { data_vencimento: "2026-12-05", data_pagamento: null, valor: 30, status: "pendente" },
      { data_vencimento: "2026-12-05", data_pagamento: "2026-12-04", valor: 70, status: "pago" },
      { data_vencimento: "2026-12-05", data_pagamento: null, valor: 999, status: "cancelado" },
    ], 2026, "2026-12-21");
    expect([r.faturado, r.recebido, r.aVencer, r.vencido, r.aPagar, r.pagarVencido]).toEqual([400, 140, 100, 160, 30, 30]);
    expect(r.atraso.map((a) => a.valor)).toEqual([100, 0, 60, 0]);
    expect(r.meses[11]).toMatchObject({ entrou: 100, saiu: 70 });
    expect(r.devedores).toEqual([{ cliente: "X", valor: 160, contas: 2, dias: 81 }]);
    // Já venceram: a de 10/12 (0 pago), a de 01/10 (40 de 100) e a de 10/12 recebida (100) → 140 de 300
    expect([r.adimplencia, r.inadimplencia, r.emAtrasoAno, r.contasVencidas, r.contasPagas]).toEqual([46.67, 53.33, 160, 3, 1]);
    // 4 contas do mesmo cliente no mesmo mês: um cliente-mês de R$ 400
    expect([r.ticketMedio, r.clientesAno]).toEqual([400, 1]);
  });

  it("adimplência ignora contas a vencer e o que foi pago a mais; ticket por cliente e mês", () => {
    const c = (o: object) => ({ cliente: "A", documento: null, competencia: "01/2026", data_vencimento: "2026-01-10", valor: 100, valor_recebido: 0, data_recebimento: null, status: "aberto", ...o });
    const r = resumirFinanceiro([
      c({ valor_recebido: 150, status: "recebido" }),           // pago a mais conta só 100
      c({ cliente: "B", competencia: "02/2026", valor: 300 }), // vencida, nada pago
      c({ competencia: "12/2026", data_vencimento: "2026-12-30", valor: 200 }), // ainda no prazo
      c({ competencia: "12/2025", data_vencimento: "2025-12-10", valor: 999 }), // outro ano
    ], [], 2026, "2026-12-21");
    expect([r.adimplencia, r.inadimplencia, r.contasVencidas, r.contasPagas]).toEqual([25, 75, 2, 1]);
    expect([r.ticketMedio, r.clientesAno]).toEqual([200, 2]); // 600 em 3 cliente-mês
    expect(resumirFinanceiro([], [], 2026, "2026-12-21")).toMatchObject({ adimplencia: null, inadimplencia: null, ticketMedio: null });
  });
});

describe("NCMs", () => {
  const l = (o: Partial<LinhaNcm>): LinhaNcm => ({ ncm: "84212300", un: "UN", uf: "PE", origem: "Nacional", cnpj: "1", fornecedor: "F1", descricao: "FILTRO", notas: 1, qtd: 10, produtos: 100, custo: 100, icms: 0, ...o });
  it("compara o custo médio por origem dentro do mesmo NCM e unidade", () => {
    const g = agruparNcm([l({}), l({ uf: "SP", cnpj: "2", fornecedor: "F2", custo: 150 }), l({ un: "CX", custo: 900 })], "uf");
    expect(g.map((x) => [x.un, x.origens.length])).toEqual([["CX", 1], ["UN", 2]]);
    expect(g[1].origens.map((o) => [o.nome, o.unitario, o.acima])).toEqual([["PE", 10, 0], ["SP", 15, 0.5]]);
  });
  it("lê os itens do XML com o custo completo", () => {
    const x = parseXmlNfe(`<nfeProc><NFe><infNFe Id="NFe${"1".repeat(44)}"><ide><nNF>5</nNF><tpNF>1</tpNF><finNFe>1</finNFe></ide>
      <emit><CNPJ>1</CNPJ><xNome>F</xNome><enderEmit><UF>SP</UF></enderEmit></emit><dest><CNPJ>2</CNPJ><xNome>D</xNome><enderDest><UF>PE</UF></enderDest></dest>
      <det nItem="1"><prod><xProd>PNEU</xProd><NCM>40111000</NCM><CFOP>6102</CFOP><uCom>UN</uCom><qCom>2.0000</qCom><vProd>100.00</vProd><vFrete>5.00</vFrete><vDesc>10.00</vDesc><indTot>1</indTot></prod>
      <imposto><ICMS><ICMS10><orig>2</orig><vICMS>7.00</vICMS><vICMSST>12.00</vICMSST></ICMS10></ICMS><IPI><IPITrib><vIPI>3.00</vIPI></IPITrib></IPI></imposto></det>
      <total><ICMSTot><vNF>110.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`);
    expect(x).toMatchObject({ ufEmit: "SP", ufDest: "PE", tpNF: "1", xNomeDest: "D" });
    expect(x!.itens).toEqual([{ ncm: "40111000", desc: "PNEU", orig: "2", cfop: "6102", un: "UN", q: 2, prod: 100, custo: 110, icms: 7 }]);
  });
});

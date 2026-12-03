import { describe, expect, it } from "vitest";
import { compararComCadastro, interpretarFichas, interpretarLinhas, interpretarTabela, lerSituacao } from "./relacao-dominio";

describe("lerSituacao", () => {
  it("reconhece ativa/inativa", () => {
    expect(lerSituacao("Ativa")).toBe(true);
    expect(lerSituacao("INATIVA")).toBe(false);
    expect(lerSituacao("I")).toBe(false);
    expect(lerSituacao("")).toBeNull();
  });
});

describe("interpretarTabela", () => {
  it("lê planilha com cabeçalho", () => {
    const rows = [
      ["Relação de Empresas"],
      ["Código", "Razão Social", "CNPJ/CPF", "Situação"],
      ["12", "ALFA COMERCIO LTDA", "12.345.678/0001-95", "Ativa"],
      ["13", "BETA SERVICOS", "98765432000198", "Inativa"],
      ["", "Total: 2", "", ""],
    ];
    expect(interpretarTabela(rows)).toEqual([
      { codigo: "12", razao_social: "ALFA COMERCIO LTDA", cnpj: "12345678000195", ativa: true },
      { codigo: "13", razao_social: "BETA SERVICOS", cnpj: "98765432000198", ativa: false },
    ]);
  });
  it("sem cabeçalho reconhecível → null", () => {
    expect(interpretarTabela([["a", "b"]])).toBeNull();
  });
});

describe("interpretarLinhas", () => {
  it("lê linhas de PDF com nome antes ou depois do CNPJ", () => {
    expect(interpretarLinhas([
      "Código  Nome  CNPJ",
      "1  ALFA COMERCIO LTDA  12.345.678/0001-95  01/01/2020  Ativa",
      "205  12.345.678/0002-76  ALFA FILIAL  Inativa",
      "Página 1 de 3",
    ])).toEqual([
      { codigo: "1", razao_social: "ALFA COMERCIO LTDA", cnpj: "12345678000195", ativa: true },
      { codigo: "205", razao_social: "ALFA FILIAL", cnpj: "12345678000276", ativa: false },
    ]);
  });
});

describe("compararComCadastro", () => {
  const cad = [
    { id: "a", razao_social: "ALFA", cnpj: "12345678000195", codigo_dominio: null, ativa: true },
    { id: "b", razao_social: "BETA", cnpj: "98.765.432/0001-98", codigo_dominio: "13", ativa: false },
    { id: "c", razao_social: "GAMA", cnpj: "11111111000111", codigo_dominio: "99", ativa: true },
    { id: "d", razao_social: "DELTA", cnpj: "22222222000122", codigo_dominio: "40", ativa: true },
  ];
  it("separa novas, reativar, completar código e inativar", () => {
    const r = compararComCadastro([
      { codigo: "12", razao_social: "ALFA", cnpj: "12345678000195", ativa: true },
      { codigo: "13", razao_social: "BETA", cnpj: "98765432000198", ativa: null },
      { codigo: "40", razao_social: "DELTA", cnpj: "22222222000122", ativa: false },
      { codigo: "50", razao_social: "NOVA", cnpj: "33333333000133", ativa: null },
      { codigo: "51", razao_social: "NOVA INATIVA", cnpj: "44444444000144", ativa: false },
    ], cad);
    expect(r.novas.map((n) => n.razao_social)).toEqual(["NOVA"]);
    expect(r.reativar.map((x) => x.empresa.id)).toEqual(["b"]);
    expect(r.completarCodigo.map((x) => x.empresa.id)).toEqual(["a"]);
    expect(r.inativar).toEqual([
      { empresa: cad[3], motivo: "inativa_no_dominio" },
      { empresa: cad[2], motivo: "ausente" },
    ]);
    expect(r.iguais).toBe(0);
  });
});

describe("interpretarFichas (Domínio · Dados cadastrais)", () => {
  const pagina = (cod: string, razao: string, cnpj: string, sit = "Ativa") => [
    "Empresa:  ESCRITORIO CONTABIL LTDA  Página:  1/2",
    "C.N.P.J.:  17.605.208/0001-37  Emissão:  12/11/2026",
    "EMPRESAS",
    "DADOS CADASTRAIS",
    `Código:  ${cod}  Data da inscrição:  20/02/2013`,
    "Apelido:  APELIDO  Insc. Suframa:",
    `Nome:  ${razao.slice(0, 20)}  Insc. Sub. Trib.:`,
    `Razão social:  ${razao}  Natureza Jurídica:  Sociedade Empresária Limitada`,
    `Número:  335  Situação:  ${sit}`,
    "Município:  RECIFE  Duração do contrato:  Indeterminado",
    "UF:  PE  Data:",
    "Telefone:  (81) 30974549  Ramo de atividade:  Atividades de contabilidade",
    "E-mail:  contato@exemplo.com.br  Outro registro:  Indeterminado",
    `CNPJ/CPF/CEI/CAEPF:  ${cnpj}  Data de registro:`,
    "Insc. estadual:  Capital social:  5.000,00",
    "Insc. municipal:  4893662  Data:  20/02/2013",
    "Sistema licenciado para ESCRITORIO CONTABIL LTDA",
  ];
  it("lê uma empresa por ficha e ignora o cabeçalho do escritório e as empresas EXEMPLO", () => {
    const r = interpretarFichas([
      ...pagina("9999", "EXEMPLO", "99.999.999/0001-91"),
      ...pagina("1", "ALFA COMERCIO E SERVICOS LTDA", "12.345.678/0001-95"),
      ...pagina("2", "BETA LTDA ME", "98.765.432/0001-98", "Inativa"),
    ]);
    expect(r).toEqual([
      {
        codigo: "1", razao_social: "ALFA COMERCIO E SERVICOS LTDA", cnpj: "12345678000195", ativa: true,
        extras: { municipio: "RECIFE", uf: "PE", inscricao_municipal: "4893662", email_responsavel: "contato@exemplo.com.br", telefone: "(81) 30974549" },
      },
      expect.objectContaining({ codigo: "2", razao_social: "BETA LTDA ME", cnpj: "98765432000198", ativa: false }),
    ]);
  });
});

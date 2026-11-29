import { describe, expect, it } from "vitest";
import { compararComCadastro, interpretarLinhas, interpretarTabela, lerSituacao } from "./relacao-dominio";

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
      ["12", "ALFA COMERCIO LTDA", "12.345.678/0001-90", "Ativa"],
      ["13", "BETA SERVICOS", "98765432000110", "Inativa"],
      ["", "Total: 2", "", ""],
    ];
    expect(interpretarTabela(rows)).toEqual([
      { codigo: "12", razao_social: "ALFA COMERCIO LTDA", cnpj: "12345678000190", ativa: true },
      { codigo: "13", razao_social: "BETA SERVICOS", cnpj: "98765432000110", ativa: false },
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
      "1  ALFA COMERCIO LTDA  12.345.678/0001-90  01/01/2020  Ativa",
      "205  12.345.678/0002-71  ALFA FILIAL  Inativa",
      "Página 1 de 3",
    ])).toEqual([
      { codigo: "1", razao_social: "ALFA COMERCIO LTDA", cnpj: "12345678000190", ativa: true },
      { codigo: "205", razao_social: "ALFA FILIAL", cnpj: "12345678000271", ativa: false },
    ]);
  });
});

describe("compararComCadastro", () => {
  const cad = [
    { id: "a", razao_social: "ALFA", cnpj: "12345678000190", codigo_dominio: null, ativa: true },
    { id: "b", razao_social: "BETA", cnpj: "98.765.432/0001-10", codigo_dominio: "13", ativa: false },
    { id: "c", razao_social: "GAMA", cnpj: "11111111000111", codigo_dominio: "99", ativa: true },
    { id: "d", razao_social: "DELTA", cnpj: "22222222000122", codigo_dominio: "40", ativa: true },
  ];
  it("separa novas, reativar, completar código e inativar", () => {
    const r = compararComCadastro([
      { codigo: "12", razao_social: "ALFA", cnpj: "12345678000190", ativa: true },
      { codigo: "13", razao_social: "BETA", cnpj: "98765432000110", ativa: null },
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

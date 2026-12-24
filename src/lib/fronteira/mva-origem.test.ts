import { describe, expect, it } from "vitest";
import {
  escolherMvaDoVinculo,
  lerMvaPorOrigem,
  mvaAjustada,
  pareceMontadora,
  resumoMvaPorOrigem,
} from "./mva-origem";

const MONTADORAS = [{ cnpj_raiz: "11111111", nome: "MOTO HONDA" }];
const AUTOPECAS = {
  mva_por_origem: {
    demais: { "4": 107.43, "7": 100.95, "12": 90.15 },
    montadora: { "4": 64.9, "7": 59.75 },
  },
};

describe("mvaAjustada", () => {
  it("reproduz as MVAs informadas pelo cliente (Protocolo 41/2008, alíquota interna 20,5%)", () => {
    expect([4, 7, 12].map((a) => mvaAjustada(71.78, a, 20.5))).toEqual([107.43, 100.95, 90.15]);
    expect([4, 7, 12].map((a) => mvaAjustada(36.56, a, 20.5))).toEqual([64.9, 59.75, 51.16]);
  });
});

describe("escolherMvaDoVinculo", () => {
  it("usa a MVA de montadora quando o emitente é de uma raiz cadastrada", () => {
    const r = escolherMvaDoVinculo(AUTOPECAS, 7, "11111111000299", MONTADORAS);
    expect(r).toMatchObject({ mva: 59.75, origem: "MONTADORA" });
  });
  it("usa a MVA dos demais fornecedores para outros emitentes", () => {
    expect(escolherMvaDoVinculo(AUTOPECAS, 12, "99999999000199", MONTADORAS)).toMatchObject({
      mva: 90.15,
      origem: "DEMAIS",
    });
  });
  it("deixa pendente a montadora sem MVA para a alíquota, em vez de usar a dos demais", () => {
    expect(escolherMvaDoVinculo(AUTOPECAS, 12, "11111111000100", MONTADORAS)).toEqual({
      pendente: expect.stringContaining("12%"),
    });
  });
  it("montadora cadastrada em NCM sem MVA própria usa a dos demais", () => {
    const p = { mva_por_origem: { demais: { "4": 50 } } };
    expect(escolherMvaDoVinculo(p, 4, "11111111000100", MONTADORAS)).toMatchObject({ mva: 50 });
  });
  it("formato antigo: um número só vale para toda alíquota e todo fornecedor", () => {
    expect(lerMvaPorOrigem({ mva: 70 })).toEqual({ demais: { "4": 70, "7": 70, "12": 70 } });
    expect(escolherMvaDoVinculo({ mva: 70 }, 7, "11111111000100", MONTADORAS)).toMatchObject({
      mva: 70,
    });
  });
  it("sem MVA no vínculo vale a tabela geral; alíquota sem valor fica pendente", () => {
    expect(escolherMvaDoVinculo({}, 4, "1", [])).toBeNull();
    expect(escolherMvaDoVinculo({ mva_por_origem: { demais: { "4": 10 } } }, 12, "1", [])).toEqual({
      pendente: expect.stringContaining("12%"),
    });
  });
});

it("resume e sugere montadoras pelo nome", () => {
  expect(resumoMvaPorOrigem(AUTOPECAS)).toBe(
    "Demais: 107,43 / 100,95 / 90,15 · Montadora: 64,9 / 59,75 / —",
  );
  expect(pareceMontadora("Moto Honda da Amazônia Ltda")).toBe(true);
  expect(pareceMontadora("Distribuidora Oxford de Peças")).toBe(false);
});

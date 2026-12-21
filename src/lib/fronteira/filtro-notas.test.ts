import { describe, expect, it } from "vitest";
import { corDaDiferenca, filtrarNotas, FILTRO_INICIAL, type NotaFiltravel } from "./filtro-notas";

const nota = (nNF: string, diferenca: number, p: Partial<NotaFiltravel> = {}): NotaFiltravel => ({
  nNF,
  cnpjEmitente: "11222333000181",
  nomeEmitente: "Peças São José",
  vNF: 100,
  icmsSefaz: 10,
  icmsCalculado: 10 + diferenca,
  diferenca,
  ...p,
});
const notas = [nota("100", 5), nota("20", -873.05), nota("3", 0.0004), nota("45", -1)];
const ids = (l: NotaFiltravel[]) => l.map((n) => n.nNF);

describe("filtrarNotas", () => {
  it("usa a cor do valor exibido: fração de centavo é cinza", () => {
    expect(corDaDiferenca(0.0004)).toBe("CINZA");
    expect(corDaDiferenca(-0.004)).toBe("CINZA");
    expect(corDaDiferenca(-0.01)).toBe("VERMELHO");
  });
  it("mantém a ordem do extrato por padrão e não altera a lista original", () => {
    expect(ids(filtrarNotas(notas, FILTRO_INICIAL))).toEqual(["100", "20", "3", "45"]);
    filtrarNotas(notas, { ...FILTRO_INICIAL, campo: "DIFERENCA" });
    expect(ids(notas)).toEqual(["100", "20", "3", "45"]);
  });
  it("ordena crescente e decrescente, com nNF como número", () => {
    expect(ids(filtrarNotas(notas, { ...FILTRO_INICIAL, campo: "NNF" }))).toEqual([
      "3",
      "20",
      "45",
      "100",
    ]);
    expect(
      ids(filtrarNotas(notas, { ...FILTRO_INICIAL, campo: "DIFERENCA", decrescente: true })),
    ).toEqual(["100", "3", "45", "20"]);
  });
  it("filtra e agrupa por cor", () => {
    expect(ids(filtrarNotas(notas, { ...FILTRO_INICIAL, cor: "VERMELHO" }))).toEqual(["20", "45"]);
    expect(ids(filtrarNotas(notas, { ...FILTRO_INICIAL, campo: "COR" }))).toEqual([
      "20",
      "45",
      "3",
      "100",
    ]);
  });
  it("busca por número, CNPJ formatado e emitente sem acento", () => {
    const b = (busca: string) => ids(filtrarNotas(notas, { ...FILTRO_INICIAL, busca }));
    expect(b("45")).toEqual(["45"]);
    expect(b("11.222.333/0001-81")).toHaveLength(4);
    expect(b("sao jose")).toHaveLength(4);
    expect(b("outro 45")).toEqual([]);
  });
});

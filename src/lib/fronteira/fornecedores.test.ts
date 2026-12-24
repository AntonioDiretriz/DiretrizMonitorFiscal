import { expect, it } from "vitest";
import { agruparFornecedores } from "./fornecedores";

it("agrupa filiais pela raiz, conta cada nota uma vez e sugere montadoras", () => {
  const r = agruparFornecedores(
    [
      {
        cnpj: "04.337.168/0001-48",
        nome: "MOTO HONDA DA AMAZONIA LTDA",
        numero: "10",
        valor: 1000,
      },
      { cnpj: "04337168000148", nome: "MOTO HONDA DA AMAZONIA LTDA", numero: "010", valor: 1000 },
      { cnpj: "04337168000229", nome: "MOTO HONDA DA AMAZONIA LTDA", numero: "11", valor: 500 },
      { cnpj: "99999999000199", nome: "PECAS DO NORDESTE LTDA", numero: "1", valor: 9000 },
      { cnpj: "123", nome: "INVALIDO", numero: "1", valor: 1 },
    ],
    [{ cnpj_raiz: "99999999", nome: "X" }],
  );
  expect(
    r.map((f) => [f.cnpj_raiz, f.notas, f.valor, f.cnpjs.length, f.sugerida, f.cadastrada]),
  ).toEqual([
    ["04337168", 2, 1500, 2, true, false],
    ["99999999", 1, 9000, 1, false, true],
  ]);
});

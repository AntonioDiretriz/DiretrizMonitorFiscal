import { expect, it } from "vitest";
import { descricaoPorNcm } from "./descricao-ncm";

it("usa a descrição mais frequente e ignora itens sem nome ou NCM incompleto", () => {
  const r = descricaoPorNcm([
    { ncm: "8409.99.99", descricao: "ANEL" },
    { ncm: "84099999", descricao: "PISTAO" },
    { ncm: "84099999", descricao: " PISTAO " },
    { ncm: "84072190", descricao: " " },
    { ncm: "8409", descricao: "X" },
  ]);
  expect(Array.from(r)).toEqual([["84099999", "PISTAO"]]);
});

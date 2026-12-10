import { expect, it } from "vitest";
import { combinaBusca } from "./busca";

it("busca só por letras não traz todas as empresas", () => {
  expect(combinaBusca("UNIPD", "UNIPDS INTELIGENCIA ARTIFICIAL LTDA", "62666125000102")).toBe(true);
  expect(combinaBusca("UNIPD", "A.V.J. ENGENHARIA LTDA", "19965131000131")).toBe(false);
});
it("ignora acento, maiúscula e espaço sobrando", () => {
  expect(combinaBusca(" inteligência ", "UNIPDS INTELIGENCIA  ARTIFICIAL")).toBe(true);
});
it("acha pelo CNPJ com ou sem pontuação", () => {
  expect(combinaBusca("62.666.125/0001", "UNIPDS", "62666125000102")).toBe(true);
  expect(combinaBusca("666125", "UNIPDS", "62.666.125/0001-02")).toBe(true);
  expect(combinaBusca("loja 2", "ALFA", "12345678000195")).toBe(false);
});
it("busca vazia mostra tudo", () => expect(combinaBusca("  ", "X")).toBe(true));

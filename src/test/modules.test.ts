import { expect, it } from "vitest";
import { ALL_MODULE_IDS, alternarModulo, alternarSubmodulo, expandirModulos } from "@/lib/modules";

it("cadastro antigo só com o módulo libera todas as telas dele", () => {
  const r = expandirModulos(["fiscal", "relatorios", "rotinas", "prazos"]);
  for (const id of ["fiscal:apuracao-lp", "fiscal:confronto-xml", "relatorios:analise", "rotinas:tarefas", "prazos:controle"]) expect(r).toContain(id);
  expect(r.some((x) => x.startsWith("financeiro"))).toBe(false);
});
it("respeita a escolha de telas específicas", () => {
  expect(expandirModulos(["fiscal", "fiscal:confronto-xml"])).toEqual(["fiscal", "fiscal:confronto-xml"]);
});
it("marcar e desmarcar módulo e tela", () => {
  const on = alternarModulo([], "relatorios");
  expect(on).toEqual(["relatorios", "relatorios:analise", "relatorios:painel"]);
  expect(alternarModulo(on, "relatorios")).toEqual([]);
  expect(alternarSubmodulo(on, "relatorios", "relatorios:analise")).toEqual(["relatorios", "relatorios:painel"]);
  expect(alternarSubmodulo(["relatorios", "relatorios:analise"], "relatorios", "relatorios:analise")).toEqual([]);
  expect(alternarSubmodulo([], "fiscal", "fiscal:confronto-xml").sort()).toEqual(["fiscal", "fiscal:confronto-xml"]);
  expect(expandirModulos(ALL_MODULE_IDS)).toHaveLength(ALL_MODULE_IDS.length);
});

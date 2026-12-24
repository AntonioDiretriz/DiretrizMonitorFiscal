import { describe, expect, it } from "vitest";
import { validarVigencia } from "./vigencia-ncm";

const outras = [
  { id: "a", vigencia_inicio: "2026-01-01", vigencia_fim: "2026-05-31" },
  { id: "b", vigencia_inicio: "2026-06-01", vigencia_fim: null },
];

describe("validarVigencia", () => {
  it("recusa fim antes do início", () => {
    expect(validarVigencia("a", "2026-03-01", "2026-02-01", outras)).toMatch(/anterior/);
  });
  it("recusa sobreposição com outra vigência", () => {
    expect(validarVigencia("a", "2026-01-01", "2026-06-15", outras)).toMatch(/sobrep/);
  });
  it("aceita correção sem sobreposição", () => {
    expect(validarVigencia("a", "2025-12-01", "2026-05-31", outras)).toBeNull();
  });
});

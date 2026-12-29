import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/dp/db", () => ({ db: {} }));

import { caminhoArquivo, ultimasApuracoes } from "./auditoria-arquivos";

describe("ultimasApuracoes", () => {
  it("fica com a mais recente de cada empresa e período", () => {
    const s = (id: string, empresa: string, periodo: string, created_at: string) => ({
      id, periodo_fiscal: periodo, created_at, empresa: { id: empresa },
    });
    const ultimas = ultimasApuracoes([
      s("a", "disnove", "11/2026", "2026-12-23T10:00:00Z"),
      s("b", "disnove", "11/2026", "2026-12-23T15:00:00Z"),
      s("c", "disnove", "10/2026", "2026-12-01T10:00:00Z"),
      s("d", "cobarsa", "11/2026", "2026-12-23T09:00:00Z"),
    ]);
    expect([...ultimas].sort()).toEqual(["b", "c", "d"]);
  });
});

describe("caminhoArquivo", () => {
  it("usa a pasta do escritório e um nome sem acentos nem espaços", () => {
    expect(caminhoArquivo("esc", "ses", 0, "Extrato Novembro ção.pdf")).toBe("esc/ses/0-Extrato_Novembro_cao.pdf");
  });
});

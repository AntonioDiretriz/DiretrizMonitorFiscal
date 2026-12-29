import { describe, expect, it } from "vitest";
import { erroDaCopia, mesmoGrupo, ordenarOrigens, perfilCopiado, vespera } from "./copiar-perfil";

describe("copiar perfil fiscal", () => {
  it("põe matriz e filiais do mesmo CNPJ raiz primeiro", () => {
    const destino = { id: "f2", razao_social: "BELEZA FILIAL 2", cnpj: "31.564.385/0003-05" };
    const lista = ordenarOrigens(
      [
        { id: "x", razao_social: "ALFA", cnpj: "11.111.111/0001-11" },
        { id: "m", razao_social: "BELEZA MATRIZ", cnpj: "31564385000143" },
        destino,
      ],
      destino,
    );
    expect(lista.map((e) => e.id)).toEqual(["m", "x"]);
    expect(mesmoGrupo("31564385000143", "31.564.385/0003-05")).toBe(true);
    expect(mesmoGrupo("", "")).toBe(false);
  });

  it("copia os campos do perfil, com as montadoras, a partir da data escolhida", () => {
    const origem = {
      empresa_id: "m", vigencia_inicio: "2026-01-01", cnae: "4772500", porte: "EPP", regime: "SIMPLES",
      aliquota_interna_default: 20.5, sistematicas_especiais: ["RMR"],
      flags: { sujeito_antecipacao: true, montadoras: [{ cnpj_raiz: "59104422", nome: "VW" }] },
    };
    expect(perfilCopiado(origem, "f2", "2026-12-01")).toEqual({
      empresa_id: "f2", cnae: "4772500", porte: "EPP", regime: "SIMPLES", aliquota_interna_default: 20.5,
      sistematicas_especiais: ["RMR"], flags: origem.flags, vigencia_inicio: "2026-12-01", vigencia_fim: null,
    });
  });

  it("não deixa começar antes do perfil vigente do destino", () => {
    expect(erroDaCopia("2026-12-01", null)).toBeNull();
    expect(erroDaCopia("2026-12-01", "2026-12-01")).toMatch(/01\/12\/2026/);
    expect(erroDaCopia("", null)).toBe("Informe a data de início.");
    expect(vespera("2026-03-01")).toBe("2026-02-28");
  });
});

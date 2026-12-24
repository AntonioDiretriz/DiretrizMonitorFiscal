import { describe, expect, it } from "vitest";
import {
  ajustarGrupo,
  erroMvaForm,
  mvaFormDeParametros,
  mvaFormVazio,
  mvaPorOrigemParaSalvar,
} from "./mva-origem-form";

describe("formulário de MVA por origem", () => {
  it("preenche as MVAs ajustadas a partir da original", () => {
    const g = ajustarGrupo({ original: "71,78", "4": "", "7": "", "12": "" }, 20.5);
    expect([g["4"], g["7"], g["12"]]).toEqual(["107,43", "100,95", "90,15"]);
  });

  it("salva e relê demais + montadora", () => {
    const f = mvaFormVazio();
    f.demais = ajustarGrupo({ ...f.demais, original: "71,78" }, 20.5);
    f.diferenciarMontadora = true;
    f.montadora = ajustarGrupo({ ...f.montadora, original: "36,56" }, 20.5);
    expect(erroMvaForm(f)).toBeNull();
    const salvo = mvaPorOrigemParaSalvar(f);
    expect(salvo).toEqual({
      demais: { original: 71.78, "4": 107.43, "7": 100.95, "12": 90.15 },
      montadora: { original: 36.56, "4": 64.9, "7": 59.75, "12": 51.16 },
    });
    expect(mvaFormDeParametros({ mva_por_origem: salvo })).toEqual(f);
  });

  it("formato antigo vira a mesma MVA nas três alíquotas", () => {
    const f = mvaFormDeParametros({ mva: 70 });
    expect([f.demais["4"], f.demais["7"], f.demais["12"], f.diferenciarMontadora]).toEqual([
      "70",
      "70",
      "70",
      false,
    ]);
  });

  it("exige as três alíquotas e aceita o NCM sem MVA", () => {
    expect(erroMvaForm(mvaFormVazio())).toBeNull();
    expect(mvaPorOrigemParaSalvar(mvaFormVazio())).toBeNull();
    const f = mvaFormVazio();
    f.demais["4"] = "10";
    expect(erroMvaForm(f)).toContain("7%");
    const g = mvaFormVazio();
    g.demais = ajustarGrupo({ ...g.demais, original: "50" }, 20.5);
    g.diferenciarMontadora = true;
    expect(erroMvaForm(g)).toContain("montadora");
  });
});

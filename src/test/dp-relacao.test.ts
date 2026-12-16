import { describe, expect, it } from "vitest";
import { interpretarRelacao, interpretarRelacaoTabela } from "@/lib/dp/folha";

// Item de texto do PDF com largura proporcional ao texto (≈5pt por caractere)
const t = (str: string, x: number, y: number) => ({ str, x, y, w: str.length * 5 });

describe("relação de funcionários do Domínio", () => {
  it("Extrato/Folha Mensal: lê 'Empr.: 483 NOME' e ignora repetidos", () => {
    const pagina = [
      t("Empresa:", 0, 832), t("26 - COBARSA MOTOS MATRIZ", 105, 833),
      t("Empr.:", 0, 739), t("483 ABNER LUCAS DA SILVA SANTOS", 51, 739), t("Situação:", 205, 739), t("Trabalhando", 237, 739),
      t("Cargo:", 0, 719), t("455 AUX DE ESTOQUE", 51, 719),
      t("Empr.:", 0, 604), t("229 AIRTON LEMOS DE BARROS", 51, 604), t("Situação:", 205, 604),
    ];
    const r = interpretarRelacao([pagina, [t("Empr.:", 0, 739), t("229 AIRTON LEMOS DE BARROS", 51, 739)]]);
    expect(r.razaoSocial).toBe("COBARSA MOTOS MATRIZ");
    expect(r.funcionarios).toEqual([
      { codigo: "483", nome: "ABNER LUCAS DA SILVA SANTOS" },
      { codigo: "229", nome: "AIRTON LEMOS DE BARROS" },
    ]);
  });

  it("Movimentos (VR/VT): nome só até a coluna seguinte", () => {
    const pagina = [
      t("Código", 13, 750), t("Nome", 44, 750), t("Referência", 213, 750), t("Valor calculado", 266, 750),
      t("253 - DESC VALE ALIMENTACAO", 0, 738),
      t("Empregados", 14, 727),
      t("179", 26, 716), t("ALINE FRANCISCO DE MELO", 44, 716), t("05/2026", 220, 716), t("84,00", 303, 716),
      t("3", 34, 705), t("ANDERSON FELIX TEIXEIRA", 44, 705), t("05/2026", 220, 705), t("79,80", 303, 705),
    ];
    expect(interpretarRelacao([pagina]).funcionarios).toEqual([
      { codigo: "179", nome: "ALINE FRANCISCO DE MELO" },
      { codigo: "3", nome: "ANDERSON FELIX TEIXEIRA" },
    ]);
  });

  it("Relação de Empregados clássica (cabeçalho num item só)", () => {
    const pagina = [
      t("Código Nome", 20, 700), t("Cargo", 160, 700), t("Admissão", 300, 700),
      t("12 MARIA DA SILVA", 20, 680), t("VENDEDORA", 160, 680), t("01/01/2024", 300, 680),
    ];
    expect(interpretarRelacao([pagina]).funcionarios).toEqual([{ codigo: "12", nome: "MARIA DA SILVA" }]);
  });

  it("Excel/CSV com Código e Nome em qualquer coluna", () => {
    const rows = [
      ["Relação de Empregados", "", "", ""],
      ["", "Código", "Nome do Empregado", "Cargo"],
      ["", "483", "Abner Lucas", "AUX"],
      ["", "229", "AIRTON LEMOS", "CONSULTOR"],
      ["", "Total", "2", ""],
    ];
    expect(interpretarRelacaoTabela(rows)).toEqual([
      { codigo: "483", nome: "ABNER LUCAS" },
      { codigo: "229", nome: "AIRTON LEMOS" },
    ]);
  });
});

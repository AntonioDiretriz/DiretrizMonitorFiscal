import * as XLSX from "xlsx";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const { regra } = vi.hoisted(() => ({ regra: { atual: null as unknown } }));

vi.mock("@/lib/dp/db", () => ({
  db: {
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: regra.atual, error: null }) };
      return q;
    },
  },
}));

import { ImportarPlanilhaLivre, type ImportacaoLivre } from "@/components/dp/ImportarPlanilhaLivre";

function arquivo(abas: Record<string, unknown[][]>) {
  const wb = XLSX.utils.book_new();
  for (const [nome, linhas] of Object.entries(abas)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), nome);
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const f = new File([buf], "rateio.xlsx");
  // jsdom: garante arrayBuffer no File
  Object.defineProperty(f, "arrayBuffer", { value: async () => buf });
  return f;
}

const planilha = arquivo({
  MATRIZ: [["RATEIO"], [], ["NOME", "MATRICULA", "TOTAL"], ["taxa emissão cartão", "", 12], ["ADMILSON", 186, 399], ["ALBENIS", 427, 420]],
  ARRUDA: [["MATRICULA", "NOME", "FUNÇÃO", "TOTAL"], [909, "CRISTIANO", "MECANICO", 399]],
});

let ultimo: ImportacaoLivre | null = null;
const onChange = (r: ImportacaoLivre) => { ultimo = r; };
beforeEach(() => { ultimo = null; regra.atual = null; });

it("na primeira vez sugere as colunas, mostra a prévia e deixa desmarcar funcionários", async () => {
  render(<ImportarPlanilhaLivre arquivo={planilha} modulo="vr" empresaId="e1" departamento="" onChange={onChange} />);
  expect(await screen.findByText(/Prévia: 2 funcionário/)).toBeInTheDocument();
  expect(screen.getByText(/VALE REFEIÇÃO R\$ 819,00/)).toBeInTheDocument();
  expect(screen.getByText("1 linha(s) ficaram de fora")).toBeInTheDocument();
  await waitFor(() => expect(ultimo?.planilha?.funcionarios).toHaveLength(2));
  expect(ultimo!.salvarRegra).toBe(true);

  fireEvent.click(screen.getByLabelText("Importar ALBENIS"));
  await waitFor(() => expect(ultimo?.planilha?.funcionarios.map((f) => f.nome)).toEqual(["ADMILSON"]));
});

it("com regra salva, aplica sozinha mesmo com as colunas em outra ordem", async () => {
  regra.atual = {
    aba: "ARRUDA", linha_cabecalho: 3, pular_sem_codigo: true,
    colunas: [
      { cabecalho: "NOME", indice: 0, papel: "nome" },
      { cabecalho: "MATRICULA", indice: 1, papel: "codigo" },
      { cabecalho: "TOTAL", indice: 2, papel: "rubrica", rubricaNome: "VALE REFEIÇÃO", rubricaCodigo: "0253" },
    ],
  };
  render(<ImportarPlanilhaLivre arquivo={planilha} modulo="vr" empresaId="e1" departamento="" onChange={onChange} />);
  expect(await screen.findByText(/Regra salva desta empresa aplicada/)).toBeInTheDocument();
  await waitFor(() => expect(ultimo?.planilha?.funcionarios).toEqual([{ tipo_calculo: "11", codigo: "909", nome: "CRISTIANO", valores: [399] }]));
  expect(ultimo!.modelo?.linhaCabecalho).toBe(1);
});

it("sem a coluna de nome, não deixa importar e diz o que falta", async () => {
  const semNome = arquivo({ A: [["MATRICULA", "VALOR"], [1, 10]] });
  render(<ImportarPlanilhaLivre arquivo={semNome} modulo="variaveis" empresaId="e1" departamento="" onChange={onChange} />);
  expect(await screen.findByText("Marque a coluna com o nome do funcionário.")).toBeInTheDocument();
  await waitFor(() => expect(ultimo?.planilha).toBeNull());
  expect(ultimo!.problemas.length).toBeGreaterThan(0);
});

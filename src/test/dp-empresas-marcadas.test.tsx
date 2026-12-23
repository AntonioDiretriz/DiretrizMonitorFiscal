import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const { dados, updates, semColunas } = vi.hoisted(() => ({
  dados: {
    empresas: [] as Record<string, unknown>[],
    dp_folha_competencias: [] as Record<string, unknown>[],
  },
  updates: [] as { valores: Record<string, unknown>; ids: string[] }[],
  semColunas: { ativo: false },
}));

vi.mock("@/lib/dp/db", () => ({
  db: {
    from: (tabela: "empresas" | "dp_folha_competencias") => {
      let colunas = "";
      let valores: Record<string, unknown> | null = null;
      const q = {
        select: (c: string) => { colunas = c; return q; },
        eq: () => q,
        order: () => q,
        update: (v: Record<string, unknown>) => { valores = v; return q; },
        in: (_: string, ids: string[]) => { updates.push({ valores: valores!, ids }); return q; },
        then: (ok: (r: unknown) => void) => {
          if (valores) return Promise.resolve({ error: null }).then(ok);
          if (semColunas.ativo && /dp_vr/.test(colunas)) return Promise.resolve({ data: null, error: { message: "column empresas.dp_variaveis does not exist" } }).then(ok);
          // Sem pedir as marcações (banco antigo), elas não vêm
          const linhas = tabela === "empresas" && !/dp_vr/.test(colunas)
            ? dados.empresas.map(({ dp_vr: _v, dp_variaveis: _d, ...e }) => e) : dados[tabela];
          return Promise.resolve({ data: linhas, error: null }).then(ok);
        },
      };
      return q;
    },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: false, user: { id: "u1", email: "dp@x.com" }, ownerUserId: "o1" }) }));
vi.mock("@/lib/dp/contato", () => ({ buscarContato: async () => null, salvarContato: async () => null }));

import DpFolha from "@/pages/dp/DpFolha";

const emp = (id: string, nome: string, o: object = {}) => ({ id, razao_social: nome, cnpj: id, codigo_dominio: null, grupo_economico: null, dp_variaveis: false, dp_vr: false, ...o });
const comp = (id: string, empresa_id: string) => ({ id, empresa_id, competencia: "11/2026", departamento: "", status: "rascunho", created_at: "", criado_por: null, criado_por_email: null });

function abrir() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><DpFolha modulo="vr" /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  updates.length = 0;
  semColunas.ativo = false;
  dados.empresas = [emp("a", "ALFA LTDA", { dp_vr: true }), emp("b", "BETA LTDA"), emp("c", "GAMA LTDA", { dp_vr: true, dp_variaveis: true })];
  dados.dp_folha_competencias = [comp("1", "a"), comp("2", "b")];
});

it("mostra só as empresas marcadas para VR, inclusive a que ainda não tem competência", async () => {
  abrir();
  expect(await screen.findByText("ALFA LTDA")).toBeInTheDocument();
  expect(screen.getByText("GAMA LTDA")).toBeInTheDocument();
  expect(screen.getByText("Nenhuma competência ainda.")).toBeInTheDocument();
  expect(screen.queryByText("BETA LTDA")).not.toBeInTheDocument();

  // Desmarcando o filtro volta a lista antiga: empresas com competência
  fireEvent.click(screen.getByRole("checkbox", { name: /Só empresas marcadas \(2\)/ }));
  expect(await screen.findByText("BETA LTDA")).toBeInTheDocument();
  expect(screen.queryByText("GAMA LTDA")).not.toBeInTheDocument();
});

it("sem nenhuma empresa marcada, mostra todas com competência e dá a dica", async () => {
  dados.empresas = dados.empresas.map((e) => ({ ...e, dp_vr: false }));
  abrir();
  expect(await screen.findByText("BETA LTDA")).toBeInTheDocument();
  expect(screen.getByText("ALFA LTDA")).toBeInTheDocument();
  expect(screen.getByText(/marque quais empresas lançam VR/)).toBeInTheDocument();
});

it("funciona com o banco ainda sem as marcações", async () => {
  semColunas.ativo = true;
  abrir();
  expect(await screen.findByText("BETA LTDA")).toBeInTheDocument();
  expect(screen.getByText("ALFA LTDA")).toBeInTheDocument();
});

it("marca e desmarca empresas de uma vez, gravando só o que mudou", async () => {
  abrir();
  await screen.findByText("ALFA LTDA");
  fireEvent.click(screen.getByRole("button", { name: "Marcar empresas" }));
  const janela = await screen.findByRole("dialog");
  fireEvent.click(within(janela).getByRole("checkbox", { name: "BETA LTDA" }));
  fireEvent.click(within(janela).getByRole("checkbox", { name: "GAMA LTDA" }));
  fireEvent.click(within(janela).getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(updates).toEqual([
    { valores: { dp_vr: true }, ids: ["b"] },
    { valores: { dp_vr: false }, ids: ["c"] },
  ]));
});

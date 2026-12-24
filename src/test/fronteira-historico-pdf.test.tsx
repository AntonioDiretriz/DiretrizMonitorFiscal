import { readFileSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { linhas, ranges, consultas, semColuna, semContestacao } = vi.hoisted(() => {
  const nota = (i: number) => ({
    id: `n${i}`,
    nnf: String(i),
    cnpj_emitente: "11222333000181",
    nome_emitente: "FORNECEDOR",
    valor_nf: 100,
    icms_sefaz: 10,
    icms_calculado: 9,
    diferenca: -1,
    icms_xml_editado: null,
    motivo_edicao: null,
    itens_xml: { calculada: true, itens: [{ ncm: "87089990", descricao: "PECA", valor: 100, icms: null }] },
  });
  return {
    ranges: [] as number[][],
    consultas: [] as string[],
    semColuna: { ativo: false },
    semContestacao: { ativo: false },
    linhas: {
      ff_sessoes_auditoria: [{
        id: "s1", created_at: "2026-12-18T12:00:00Z", periodo_fiscal: "11/2026", numero_extrato: "123",
        status: "CONCLUIDA", total_casos: 1001, valor_recuperavel: -1001,
        empresa: { id: "e1", razao_social: "EMPRESA TESTE", cnpj: "11222333000181", inscricao_estadual: "123456789" },
      }],
      ff_conferencia_notas: Array.from({ length: 1001 }, (_, i) => nota(i)),
      ff_ncms_regimes: [{ ncm: "8708", regime: "ST", vigencia_inicio: "2020-01-01", vigencia_fim: null }],
    } as Record<string, unknown[]>,
  };
});

vi.mock("@/lib/dp/db", () => ({
  db: {
    from: (tabela: string) => {
      let dados = linhas[tabela] ?? [];
      let colunas = "";
      const q = {
        select: (c: string) => { colunas = c; consultas.push(`${tabela}:${c}`); return q; },
        eq: () => q,
        order: () => q,
        range: (de: number, ate: number) => {
          ranges.push([de, ate]);
          dados = dados.slice(de, ate + 1);
          return q;
        },
        then: (ok: (r: unknown) => void) => {
          if (semContestacao.ativo && colunas.includes("data_vencimento"))
            return Promise.resolve({ data: null, error: { message: "column ff_sessoes_auditoria.data_vencimento does not exist" } }).then(ok);
          if (semContestacao.ativo && colunas.includes("contestar"))
            return Promise.resolve({ data: null, error: { message: "column ff_conferencia_notas.contestar does not exist" } }).then(ok);
          if (semColuna.ativo && colunas.includes("itens_xml"))
            return Promise.resolve({ data: null, error: { message: "column ff_conferencia_notas.itens_xml does not exist" } }).then(ok);
          return Promise.resolve({ data: dados, error: null }).then(ok);
        },
      };
      return q;
    },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ podeExcluir: true }) }));

import { HistoricoAuditorias } from "@/components/fronteira/HistoricoAuditorias";

const criarUrl = vi.fn((_: Blob) => "blob:relatorio");

beforeEach(() => {
  ranges.length = 0;
  consultas.length = 0;
  semColuna.ativo = false;
  semContestacao.ativo = false;
  criarUrl.mockClear();
  URL.createObjectURL = criarUrl as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  const logo = new Uint8Array(readFileSync("src/assets/logo-diretriz-branco.png"));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => logo })));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><HistoricoAuditorias /></MemoryRouter>
    </QueryClientProvider>,
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("baixa o relatório em PDF com todas as notas, inclusive acima de 1000", async () => {
  let arquivo = "";
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    arquivo = this.download;
  });
  fireEvent.click(await screen.findByLabelText("Baixar relatório de contestação (PDF)"));
  await waitFor(() => expect(arquivo).toMatch(/^contestacao_icms_fronteira_EMPRESA_TESTE_11-2026_.*\.pdf$/), { timeout: 8000 });
  expect(criarUrl.mock.calls[0]![0].type).toBe("application/pdf");
  expect(ranges).toEqual([[0, 999], [1000, 1999]]);
  expect(consultas.some((c) => c.includes("itens_xml") && c.includes("texto_descricao"))).toBe(true);
}, 30_000);

it("abre o relatório em uma nova aba aberta no próprio clique", async () => {
  const aba = { location: { href: "" }, close: vi.fn() };
  const abrir = vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
  fireEvent.click(await screen.findByLabelText("Ver relatório de contestação (PDF)"));
  expect(abrir).toHaveBeenCalledTimes(1); // antes de qualquer espera
  await waitFor(() => expect(aba.location.href).toBe("blob:relatorio"), { timeout: 8000 });
  expect(aba.close).not.toHaveBeenCalled();
}, 30_000);

it("gera o PDF mesmo com o banco ainda sem a coluna dos itens", async () => {
  semColuna.ativo = true;
  const aba = { location: { href: "" }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
  fireEvent.click(await screen.findByLabelText("Ver relatório de contestação (PDF)"));
  await waitFor(() => expect(aba.location.href).toBe("blob:relatorio"), { timeout: 8000 });
}, 30_000);

it("gera o PDF com o banco ainda sem as colunas da contestação, usando a sugestão", async () => {
  semContestacao.ativo = true;
  const aba = { location: { href: "" }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
  fireEvent.click(await screen.findByLabelText("Ver relatório de contestação (PDF)"));
  await waitFor(() => expect(aba.location.href).toBe("blob:relatorio"), { timeout: 8000 });
  expect(aba.close).not.toHaveBeenCalled();
  expect(consultas.some((c) => c.startsWith("ff_conferencia_notas") && c.includes("itens_xml") && !c.includes("contestar"))).toBe(true);
}, 30_000);

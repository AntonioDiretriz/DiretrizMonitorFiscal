import { afterEach, expect, it, vi } from "vitest";
import { buscarCnpj, camposFaltantes } from "./cnpj";

const resp = (status: number, body: unknown = {}) => ({ ok: status === 200, status, json: async () => body }) as Response;
afterEach(() => vi.unstubAllGlobals());

it("completa só o que está vazio", () => {
  const novo = { cep: "50610120", logradouro: "RUA A", numero: "335", complemento: "", bairro: "MADALENA", municipio: "RECIFE", uf: "PE" };
  expect(camposFaltantes({ municipio: "OLINDA", uf: " ", bairro: null }, novo)).toEqual({ cep: "50610120", logradouro: "RUA A", numero: "335", bairro: "MADALENA", uf: "PE" });
});
it("usa a segunda base quando a primeira falha", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(resp(429)).mockResolvedValueOnce(resp(200, { razao_social: "X", estabelecimento: { cep: "50.610-120", municipio: { nome: "Recife" }, estado: { sigla: "PE" } } })));
  expect((await buscarCnpj("1")).endereco).toMatchObject({ cep: "50610120", municipio: "Recife", uf: "PE" });
});
it("diferencia CNPJ inexistente de serviço ocupado", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(resp(404)));
  await expect(buscarCnpj("1")).rejects.toThrow("não encontrado");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(resp(429)));
  await expect(buscarCnpj("1")).rejects.toThrow("ocupado");
});

const normal = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Busca por nome (sem diferenciar acento ou maiúscula) ou por parte do CNPJ. */
export function combinaBusca(busca: string, nome: string | null | undefined, cnpj?: string | null): boolean {
  const termo = normal(busca);
  if (!termo) return true;
  if (normal(nome ?? "").includes(termo)) return true;
  // Só compara com o CNPJ se a busca for um número (com ou sem pontuação)
  const digitos = busca.replace(/\D/g, "");
  return !!digitos && /^[\d\s./-]+$/.test(busca) && (cnpj ?? "").replace(/\D/g, "").includes(digitos);
}

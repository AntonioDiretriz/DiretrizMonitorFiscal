// Nome do produto dos NCMs da empresa (empresa_ncm_calculo.descricao_produto).
// NCMs cadastrados à mão nascem sem nome; ele é completado pelas notas das auditorias.


export interface ItemComDescricao {
  ncm: string | null;
  descricao: string | null;
}

/** Descrição mais frequente de cada NCM (8 dígitos). */
export function descricaoPorNcm(itens: ItemComDescricao[]): Map<string, string> {
  const contagem = new Map<string, Map<string, number>>();
  for (const it of itens) {
    const ncm = (it.ncm ?? "").replace(/\D/g, "");
    const descricao = it.descricao?.trim();
    if (ncm.length !== 8 || !descricao) continue;
    const c = contagem.get(ncm) ?? new Map<string, number>();
    c.set(descricao, (c.get(descricao) ?? 0) + 1);
    contagem.set(ncm, c);
  }
  return new Map(
    Array.from(contagem, ([ncm, c]) => [ncm, Array.from(c).sort((a, b) => b[1] - a[1])[0]![0]]),
  );
}

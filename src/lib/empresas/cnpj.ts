/** Consulta de CNPJ em bases públicas (BrasilAPI e, se falhar, cnpj.ws). */
export type EnderecoCnpj = { cep: string; logradouro: string; numero: string; complemento: string; bairro: string; municipio: string; uf: string };
export type DadosCnpj = { razao_social: string; endereco: EnderecoCnpj };
export const CAMPOS_ENDERECO = ["cep", "logradouro", "numero", "complemento", "bairro", "municipio", "uf"] as const;

const t = (v: unknown) => String(v ?? "").trim();
/** Desiste depois de 8 s para não travar a tela. */
async function consultar(url: string): Promise<Response | null> {
  const c = new AbortController();
  const limite = setTimeout(() => c.abort(), 8000);
  try { return await fetch(url, { signal: c.signal }); } catch { return null; } finally { clearTimeout(limite); }
}

export async function buscarCnpj(cnpj: string): Promise<DadosCnpj> {
  const r1 = await consultar(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
  if (r1?.ok) {
    const d = await r1.json();
    return {
      razao_social: t(d.razao_social),
      endereco: { cep: t(d.cep).replace(/\D/g, ""), logradouro: t(d.logradouro), numero: t(d.numero), complemento: t(d.complemento), bairro: t(d.bairro), municipio: t(d.municipio), uf: t(d.uf) },
    };
  }
  const r2 = await consultar(`https://publica.cnpj.ws/cnpj/${cnpj}`);
  if (r2?.ok) {
    const d = await r2.json();
    const e = d.estabelecimento ?? {};
    return {
      razao_social: t(d.razao_social),
      endereco: { cep: t(e.cep).replace(/\D/g, ""), logradouro: t(e.logradouro), numero: t(e.numero), complemento: t(e.complemento), bairro: t(e.bairro), municipio: t(e.municipio?.nome), uf: t(e.estado?.sigla) },
    };
  }
  throw new Error(r1?.status === 404 || r2?.status === 404 ? "CNPJ não encontrado" : "Serviço de consulta ocupado");
}

/** Só os campos que estão vazios no cadastro e vieram na consulta. */
export function camposFaltantes(atual: Partial<Record<keyof EnderecoCnpj, string | null>>, novo: EnderecoCnpj): Partial<EnderecoCnpj> {
  return Object.fromEntries(CAMPOS_ENDERECO.filter((k) => !atual[k]?.trim() && novo[k]).map((k) => [k, novo[k]]));
}

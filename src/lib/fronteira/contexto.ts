/**
 * Monta o contexto fiscal (perfil vigente + dados do cálculo por NCM da empresa) para
 * calcular as notas da auditoria. No sistema original isso rodava em "server functions";
 * aqui roda no navegador com o cliente Supabase do usuário (as políticas de RLS isolam
 * os dados por escritório).
 */
import { db } from "@/lib/dp/db";
import type { NotaXML } from "./fronteiraFiscal";
import type { ContextoCalculo, MvaRow } from "./motor-calculo";
import type { ContextoDaNota, DadosCalculoPorItem } from "./calculo-nota-por-item";
import { ordenarCampos, type CampoXmlDef } from "./campos-xml";
import type { LogicaDoItem, VinculoNcmCalculo } from "./resolver-calculo-item";

export const soDigitos = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/** MVA do Anexo 12 para o CNAE na data (equivalente à função SQL mva_anexo12). */
async function mvaAnexo12(cnae: string, data: string): Promise<number | null> {
  const { data: linhas, error } = await db
    .from("ff_anexos_cnae")
    .select("mva, vigencia_inicio, vigencia_fim")
    .eq("anexo", 12)
    .eq("cnae", soDigitos(cnae));
  if (error) throw new Error("Não foi possível consultar a MVA do Anexo 12");
  type LinhaAnexo = { mva: number | null; vigencia_inicio: string | null; vigencia_fim: string | null };
  const vigentes = ((linhas ?? []) as LinhaAnexo[])
    .filter((l) => (!l.vigencia_inicio || l.vigencia_inicio <= data) && (!l.vigencia_fim || l.vigencia_fim >= data))
    .sort((a, b) => String(b.vigencia_inicio ?? "").localeCompare(String(a.vigencia_inicio ?? "")));
  const mva = vigentes[0]?.mva;
  return mva != null ? Number(mva) : null;
}

async function perfilVigente(empresaId: string, data: string): Promise<ContextoCalculo["perfil"]> {
  const { data: perfil, error } = await db
    .from("ff_perfis_fiscais")
    .select("*")
    .eq("empresa_id", empresaId)
    .lte("vigencia_inicio", data)
    .or(`vigencia_fim.is.null,vigencia_fim.gte.${data}`)
    .order("vigencia_inicio", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Não foi possível carregar o perfil fiscal da empresa");
  if (!perfil) return null;
  const cnaePrincipal = perfil.cnae?.split("/")[0]?.trim();
  return {
    regime: perfil.regime,
    aliquota_interna_default: Number(perfil.aliquota_interna_default ?? 20.5),
    cnae: perfil.cnae,
    porte: perfil.porte,
    flags: (perfil.flags ?? null) as Record<string, unknown> | null,
    mva_anexo12: cnaePrincipal ? await mvaAnexo12(cnaePrincipal, data) : null,
  };
}

/** Lê todas as linhas de uma consulta, em páginas de 1.000 (limite padrão da API). */
async function todasAsLinhas<T>(
  pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const linhas: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await pagina(de, de + 999);
    if (error) throw new Error("Não foi possível carregar as informações de cálculo");
    linhas.push(...(data ?? []));
    if ((data ?? []).length < 1000) return linhas;
  }
}

/** Lógicas, campos do XML, MVAs, alíquotas internas e vínculos NCM → lógica das empresas. */
export async function carregarDadosCalculo(empresaIds: string[]): Promise<DadosCalculoPorItem> {
  const [logicas, campos, mvas, aliquotas, vinculos] = await Promise.all([
    todasAsLinhas((de, ate) =>
      db.from("ff_logicas_calculo").select("id, nome, ativa, formula_codigo, parametros, fluxo").range(de, ate),
    ),
    todasAsLinhas((de, ate) => db.from("ff_campos_xml").select("*").eq("ativo", true).range(de, ate)),
    todasAsLinhas((de, ate) => db.from("ff_mvas").select("*").range(de, ate)),
    todasAsLinhas((de, ate) => db.from("ff_aliquotas_internas").select("*").range(de, ate)),
    empresaIds.length
      ? todasAsLinhas((de, ate) =>
          db.from("ff_empresa_ncm_calculo").select("*").in("empresa_id", empresaIds).order("id").range(de, ate),
        ).catch(() => {
          throw new Error(
            "Não foi possível carregar os NCMs da empresa. Rode no Supabase o SQL 20261223b_fronteira_ncm_por_empresa.sql.",
          );
        })
      : Promise.resolve([]),
  ]);
  const vinculosPorEmpresa: Record<string, VinculoNcmCalculo[]> = {};
  for (const v of vinculos as { empresa_id: string }[]) {
    (vinculosPorEmpresa[v.empresa_id] ??= []).push(v as unknown as VinculoNcmCalculo);
  }
  return {
    logicas: logicas as unknown as LogicaDoItem[],
    camposXml: ordenarCampos(campos as unknown as CampoXmlDef[]),
    mvas: mvas as unknown as MvaRow[],
    aliquotasInternas: aliquotas as unknown as DadosCalculoPorItem["aliquotasInternas"],
    vinculosPorEmpresa,
  };
}

/** Dados para calcular na tela as notas da auditoria. */
export interface CalculoDasNotas {
  dados: DadosCalculoPorItem;
  contextos: Record<string, ContextoDaNota>;
  /** NCMs novos registrados como "A classificar" na empresa. */
  ncmsAClassificar: number;
  /** NCMs classificados automaticamente pelo cálculo das empresas do mesmo regime. */
  ncmsAutomaticos: number;
}

/**
 * Auditoria: o usuário escolhe a empresa e todas as notas são calculadas pelos vínculos
 * NCM → lógica dela. Registra os NCMs sem vínculo como "A classificar" e carrega o perfil fiscal
 * vigente na emissão. Nota destinada a outro CNPJ fica pendente.
 */
export async function carregarCalculoDasNotas(
  empresaId: string,
  notas: NotaXML[],
  opcoes: { registrarNcms?: boolean } = {},
): Promise<CalculoDasNotas> {
  const { data: empresa, error: erroEmpresa } = await db
    .from("empresas")
    .select("id, cnpj")
    .eq("id", empresaId)
    .maybeSingle();
  if (erroEmpresa) throw new Error(`Não foi possível carregar a empresa: ${erroEmpresa.message}`);
  if (!empresa) throw new Error("Empresa não encontrada");
  const cnpjEmpresa = soDigitos(empresa.cnpj);

  const contextos: Record<string, ContextoDaNota> = {};
  const perfis = new Map<string, Promise<ContextoCalculo["perfil"]>>();
  for (const nota of notas) {
    const cnpjDest = soDigitos(nota.cnpjDestinatario);
    if (cnpjDest && cnpjEmpresa && cnpjDest !== cnpjEmpresa) {
      contextos[nota.chaveAcesso] = {
        empresaId: null,
        perfil: null,
        motivo: `Nota destinada a outro CNPJ (${cnpjDest}), não à empresa selecionada`,
      };
      continue;
    }
    const dataEmissao = nota.data_emissao ?? "";
    if (dataEmissao && !perfis.has(dataEmissao)) perfis.set(dataEmissao, perfilVigente(empresa.id, dataEmissao));
    contextos[nota.chaveAcesso] = {
      empresaId: empresa.id,
      perfil: dataEmissao ? await perfis.get(dataEmissao)! : null,
    };
  }

  // Descoberta: NCMs das notas sem vínculo vigente viram "A classificar" (idempotente).
  let ncmsAClassificar = 0;
  const itens = notas.flatMap((n) =>
    contextos[n.chaveAcesso]?.empresaId && n.data_emissao
      ? (n.itens ?? []).map((it) => ({ ncm: it.ncm, descricao: it.xProd ?? null, data: n.data_emissao }))
      : [],
  );
  if (opcoes.registrarNcms !== false && itens.length > 0) {
    const { data: novos, error } = await db.rpc("ff_registrar_ncms_a_classificar", {
      p_empresa_id: empresa.id,
      p_itens: itens,
    });
    if (error) throw new Error(`Não foi possível registrar os NCMs para classificação: ${error.message}`);
    ncmsAClassificar = Number(novos ?? 0);
  }

  // NCMs pendentes recebem o cálculo das empresas do mesmo regime (complementar: falha não impede).
  let ncmsAutomaticos = 0;
  if (opcoes.registrarNcms !== false) {
    const { data: auto, error } = await db.rpc("ff_classificar_ncms_automatico", { p_empresa_id: empresa.id });
    if (error) console.error("Classificação automática dos NCMs", error);
    else ncmsAutomaticos = Number(auto ?? 0);
  }

  return {
    dados: await carregarDadosCalculo([empresa.id]),
    contextos,
    ncmsAClassificar: Math.max(0, ncmsAClassificar - ncmsAutomaticos),
    ncmsAutomaticos,
  };
}

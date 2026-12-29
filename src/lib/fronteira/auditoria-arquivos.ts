// Arquivos da auditoria (extrato SEFAZ e notas) guardados para reabrir e corrigir depois,
// e a escolha da apuração que vale quando o mesmo período é refeito.
import { db } from "@/lib/dp/db";

/** Bucket privado com uma pasta por escritório (ver 20261229_fronteira_reabrir_auditoria.sql). */
export const BUCKET_AUDITORIAS = "ff-auditorias";

export interface ArquivoGuardado {
  path: string;
  nome: string;
}
export interface ArquivosAuditoria {
  extrato: ArquivoGuardado;
  notas: ArquivoGuardado[];
}

interface SessaoResumo {
  id: string;
  created_at: string;
  periodo_fiscal: string;
  empresa_id?: string | null;
  empresa?: { id: string } | null;
}

/**
 * Ids das apurações que valem: a mais recente de cada empresa e período.
 * As anteriores do mesmo período foram substituídas ao refazer a apuração.
 */
export function ultimasApuracoes(sessoes: SessaoResumo[]): Set<string> {
  const ultima = new Map<string, SessaoResumo>();
  for (const s of sessoes) {
    const chave = `${s.empresa_id ?? s.empresa?.id ?? ""}|${s.periodo_fiscal}`;
    const atual = ultima.get(chave);
    if (!atual || s.created_at > atual.created_at) ultima.set(chave, s);
  }
  return new Set(Array.from(ultima.values(), (s) => s.id));
}

const nomeSeguro = (n: string) =>
  n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "_").slice(-120);

/** Caminho no bucket: pasta do escritório / auditoria / ordem-nome. */
export function caminhoArquivo(escritorioId: string, sessaoId: string, indice: number, nome: string) {
  return `${escritorioId}/${sessaoId}/${indice}-${nomeSeguro(nome)}`;
}

/** Envia o extrato e as notas para o bucket. Retorna onde ficaram. */
export async function guardarArquivos(
  escritorioId: string,
  sessaoId: string,
  extrato: File,
  notas: File[],
): Promise<ArquivosAuditoria> {
  const enviar = async (f: File, i: number): Promise<ArquivoGuardado> => {
    const path = caminhoArquivo(escritorioId, sessaoId, i, f.name);
    const { error } = await db.storage.from(BUCKET_AUDITORIAS).upload(path, f, { upsert: true, contentType: f.type || undefined });
    if (error) throw new Error(`${f.name}: ${error.message}`);
    return { path, nome: f.name };
  };
  const guardados: ArquivoGuardado[] = [];
  const todos = [extrato, ...notas];
  // Poucos envios ao mesmo tempo: um .zip grande ou centenas de XMLs não travam o navegador.
  for (let i = 0; i < todos.length; i += 5) {
    guardados.push(...(await Promise.all(todos.slice(i, i + 5).map((f, j) => enviar(f, i + j)))));
  }
  const [primeiro, ...resto] = guardados;
  return { extrato: primeiro, notas: resto };
}

/** Baixa os arquivos guardados de uma auditoria. */
export async function baixarArquivos(arquivos: ArquivosAuditoria): Promise<{ extrato: File; notas: File[] }> {
  const baixar = async (a: ArquivoGuardado) => {
    const { data, error } = await db.storage.from(BUCKET_AUDITORIAS).download(a.path);
    if (error || !data) throw new Error(`Falha ao baixar ${a.nome}${error ? `: ${error.message}` : ""}`);
    return new File([data], a.nome, { type: data.type });
  };
  const [extrato, ...notas] = await Promise.all([arquivos.extrato, ...arquivos.notas].map(baixar));
  return { extrato, notas };
}

/** Apaga do bucket os arquivos de uma auditoria (ao excluí-la). Falhas não impedem a exclusão. */
export async function apagarArquivos(arquivos: Partial<ArquivosAuditoria> | null | undefined) {
  const paths = [arquivos?.extrato, ...(arquivos?.notas ?? [])].filter(Boolean).map((a) => (a as ArquivoGuardado).path);
  if (paths.length === 0) return;
  const { error } = await db.storage.from(BUCKET_AUDITORIAS).remove(paths);
  if (error) console.error("Arquivos da auditoria", error);
}

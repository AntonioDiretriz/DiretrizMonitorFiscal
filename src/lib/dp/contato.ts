import { db } from "@/lib/dp/db";
import { listaEmails, type ModuloFolha } from "@/lib/dp/folha";

// E-mail do responsável/gestor no cliente: recebe o Excel sempre que o DP gera a planilha.
// Um cadastro por empresa + setor + módulo (vale para todas as competências).
export type ChaveContato = { empresa_id: string; modulo: ModuloFolha | string; departamento: string | null };

const setor = (d: string | null | undefined) => (d ?? "").trim().toUpperCase();

export async function buscarContato(k: ChaveContato) {
  const { data, error } = await db.from("dp_folha_contatos").select("id, emails")
    .eq("empresa_id", k.empresa_id).eq("modulo", k.modulo).eq("departamento", setor(k.departamento)).maybeSingle();
  if (error) throw error;
  return data as { id: string; emails: string } | null;
}

/** Salva (ou remove, se vazio) os e-mails. Devolve a mensagem de erro, se houver. */
export async function salvarContato(k: ChaveContato, escritorioId: string | null | undefined, texto: string): Promise<string | null> {
  const { validos, invalidos } = listaEmails(texto);
  if (invalidos.length) return `E-mail inválido: ${invalidos.join(", ")}`;
  const { error } = validos.length
    ? await db.from("dp_folha_contatos").upsert(
        { escritorio_id: escritorioId, empresa_id: k.empresa_id, modulo: k.modulo, departamento: setor(k.departamento), emails: validos.join(", ") },
        { onConflict: "empresa_id,modulo,departamento" })
    : await db.from("dp_folha_contatos").delete()
        .eq("empresa_id", k.empresa_id).eq("modulo", k.modulo).eq("departamento", setor(k.departamento));
  return error?.message ?? null;
}

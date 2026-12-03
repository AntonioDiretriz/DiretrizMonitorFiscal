import { useState } from "react";
import { toast } from "sonner";
import { FileUp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { compararComCadastro, lerRelacaoEmpresas, type Comparacao, type EmpresaCadastro } from "@/lib/empresas/relacao-dominio";

const fmtDoc = (d: string) => d.length === 14
  ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")
  : d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");

/** Todas as empresas do escritório (o Supabase devolve no máximo 1000 por consulta). */
async function carregarCadastro(): Promise<EmpresaCadastro[]> {
  const todas: EmpresaCadastro[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await db.from("empresas").select("id, razao_social, cnpj, codigo_dominio, ativa").order("razao_social").range(de, de + 999);
    if (error) throw error;
    todas.push(...((data ?? []) as EmpresaCadastro[]));
    if (!data || data.length < 1000) return todas;
  }
}

type Grupo = "novas" | "reativar" | "completarCodigo" | "inativar";

/**
 * Importa a "Relação de Empresas" do Domínio: cadastra as novas, reativa as
 * que voltaram, completa o código do Domínio e inativa as que não estão no arquivo.
 * Nada é aplicado antes da conferência.
 */
export function ImportarRelacaoDominio({ aberto, onOpenChange, onConcluido }: {
  aberto: boolean; onOpenChange: (o: boolean) => void; onConcluido: () => void;
}) {
  const { ownerUserId } = useAuth();
  const [lendo, setLendo] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [total, setTotal] = useState(0);
  const [comp, setComp] = useState<Comparacao | null>(null);
  const [marcados, setMarcados] = useState<Record<Grupo, Set<string>>>({ novas: new Set(), reativar: new Set(), completarCodigo: new Set(), inativar: new Set() });

  const fechar = (o: boolean) => { if (!o) { setComp(null); setTotal(0); } onOpenChange(o); };

  async function ler(file: File) {
    setLendo(true);
    try {
      const [lidas, cadastro] = await Promise.all([lerRelacaoEmpresas(file), carregarCadastro()]);
      const c = compararComCadastro(lidas, cadastro);
      setTotal(lidas.length);
      setComp(c);
      setMarcados({
        novas: new Set(c.novas.map((n) => n.cnpj)),
        reativar: new Set(c.reativar.map((x) => x.empresa.id)),
        completarCodigo: new Set(c.completarCodigo.map((x) => x.empresa.id)),
        inativar: new Set(c.inativar.map((x) => x.empresa.id)),
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLendo(false);
    }
  }

  const alternar = (g: Grupo, k: string) => setMarcados((m) => {
    const s = new Set(m[g]);
    if (s.has(k)) s.delete(k); else s.add(k);
    return { ...m, [g]: s };
  });
  const alternarTodos = (g: Grupo, chaves: string[]) => setMarcados((m) => ({
    ...m, [g]: m[g].size === chaves.length ? new Set<string>() : new Set(chaves),
  }));

  async function aplicar() {
    if (!comp || !ownerUserId) return;
    const novas = comp.novas.filter((n) => marcados.novas.has(n.cnpj));
    const reativar = comp.reativar.filter((x) => marcados.reativar.has(x.empresa.id)).map((x) => x.empresa.id);
    const inativar = comp.inativar.filter((x) => marcados.inativar.has(x.empresa.id)).map((x) => x.empresa.id);
    const codigos = comp.completarCodigo.filter((x) => marcados.completarCodigo.has(x.empresa.id));
    if (inativar.length && !window.confirm(`Inativar ${inativar.length} empresa(s)? Elas deixam de aparecer nas rotinas e listas, mas podem ser reativadas depois.`)) return;
    setAplicando(true);
    const falhas: string[] = [];
    try {
      for (let i = 0; i < novas.length; i += 200) {
        const { error } = await db.from("empresas").insert(novas.slice(i, i + 200).map((n) => ({
          ...n.extras, user_id: ownerUserId, cnpj: n.cnpj, razao_social: n.razao_social.toUpperCase(), codigo_dominio: n.codigo || null, ativa: true,
        })));
        if (error) falhas.push(`Cadastro: ${error.message}`);
      }
      for (const [ids, ativa] of [[reativar, true], [inativar, false]] as const) {
        for (let i = 0; i < ids.length; i += 200) {
          const { error } = await db.from("empresas").update({ ativa }).in("id", ids.slice(i, i + 200));
          if (error) falhas.push(`${ativa ? "Reativar" : "Inativar"}: ${error.message}`);
        }
      }
      for (const x of codigos) {
        const { error } = await db.from("empresas").update({ codigo_dominio: x.lida.codigo }).eq("id", x.empresa.id);
        if (error) falhas.push(`${x.empresa.razao_social}: ${error.message}`);
      }
      if (falhas.length) toast.error("Parte das alterações falhou", { description: falhas.slice(0, 3).join(" · ") });
      else toast.success(`Pronto: ${novas.length} cadastrada(s), ${reativar.length} reativada(s), ${inativar.length} inativada(s), ${codigos.length} código(s) preenchido(s).`);
      onConcluido();
      fechar(false);
    } finally {
      setAplicando(false);
    }
  }

  const secoes: { g: Grupo; titulo: string; itens: { k: string; nome: string; doc: string; extra?: string }[] }[] = comp ? [
    { g: "novas", titulo: "Empresas novas (serão cadastradas)", itens: comp.novas.map((n) => ({ k: n.cnpj, nome: n.razao_social, doc: n.cnpj, extra: n.codigo && `cód. ${n.codigo}` })) },
    { g: "reativar", titulo: "Inativas na plataforma que estão no arquivo (serão reativadas)", itens: comp.reativar.map((x) => ({ k: x.empresa.id, nome: x.empresa.razao_social, doc: x.lida.cnpj })) },
    { g: "inativar", titulo: "Serão inativadas", itens: comp.inativar.map((x) => ({ k: x.empresa.id, nome: x.empresa.razao_social, doc: (x.empresa.cnpj ?? "").replace(/\D/g, ""), extra: x.motivo === "ausente" ? "não está no arquivo" : "inativa no Domínio" })) },
    { g: "completarCodigo", titulo: "Sem código do Domínio (será preenchido)", itens: comp.completarCodigo.map((x) => ({ k: x.empresa.id, nome: x.empresa.razao_social, doc: x.lida.cnpj, extra: `cód. ${x.lida.codigo}` })) },
  ] : [];
  const nenhuma = secoes.every((s) => !s.itens.length);

  return (
    <Dialog open={aberto} onOpenChange={fechar}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar relação de empresas do Domínio</DialogTitle>
          <DialogDescription>
            Envie a Relação de Empresas exportada do Domínio (Excel, CSV ou PDF). As empresas são comparadas pelo CNPJ e nada muda antes de você conferir e confirmar.
          </DialogDescription>
        </DialogHeader>

        {!comp ? (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground hover:border-primary">
            {lendo ? <Loader2 className="h-6 w-6 animate-spin text-primary" /> : <FileUp className="h-6 w-6 text-primary" />}
            {lendo ? "Lendo o arquivo…" : "Clique para escolher o arquivo"}
            <Input type="file" className="hidden" accept=".xls,.xlsx,.csv,.pdf" disabled={lendo}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = ""; }} />
          </label>
        ) : (
          <div className="space-y-5">
            <p className="text-sm">
              <b>{total}</b> empresas no arquivo · <b>{comp.iguais}</b> já estão em dia na plataforma.
            </p>
            {nenhuma && <p className="rounded-md bg-muted p-4 text-sm">Nada para alterar: o cadastro já está igual ao arquivo.</p>}
            {secoes.filter((s) => s.itens.length).map((s) => (
              <section key={s.g} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{s.titulo} <span className="font-normal text-muted-foreground">({marcados[s.g].size} de {s.itens.length})</span></h3>
                  <Button size="sm" variant="ghost" onClick={() => alternarTodos(s.g, s.itens.map((i) => i.k))}>
                    {marcados[s.g].size === s.itens.length ? "Desmarcar todas" : "Marcar todas"}
                  </Button>
                </div>
                <div className="max-h-56 overflow-y-auto rounded-md border">
                  {s.itens.map((i) => (
                    <label key={i.k} className="flex cursor-pointer items-center gap-3 border-b px-3 py-1.5 text-sm last:border-b-0 hover:bg-muted/50">
                      <Checkbox checked={marcados[s.g].has(i.k)} onCheckedChange={() => alternar(s.g, i.k)} />
                      <span className="min-w-0 flex-1 truncate">{i.nome}</span>
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">{fmtDoc(i.doc)}</span>
                      {i.extra && <span className="shrink-0 text-xs text-muted-foreground">{i.extra}</span>}
                    </label>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {comp && (
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setComp(null)} disabled={aplicando}>Escolher outro arquivo</Button>
            <Button onClick={aplicar} disabled={aplicando || nenhuma || Object.values(marcados).every((m) => !m.size)}>
              {aplicando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Aplicar alterações marcadas
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

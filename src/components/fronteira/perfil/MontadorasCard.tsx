import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Factory, Loader2, Plus, Search, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { db as supabase } from "@/lib/dp/db";
import { formatBRL } from "@/lib/fronteira/format";
import {
  agruparFornecedores,
  carregarNotasDeFornecedores,
  salvarMontadoras,
  type Fornecedor,
  type NotaDeFornecedor,
} from "@/lib/fronteira/fornecedores";
import { lerMontadoras, type Montadora } from "@/lib/fronteira/mva-origem";

const fmtRaiz = (r: string) => `${r.slice(0, 2)}.${r.slice(2, 5)}.${r.slice(5, 8)}`;
const MAX_LINHAS = 30;

/**
 * Fornecedores tratados como montadora. Nos NCMs com MVA de montadora, as notas desses
 * fornecedores (qualquer filial) usam essa MVA; as dos demais, a MVA dos demais fornecedores.
 */
export function MontadorasCard({
  empresaId,
  flags,
}: {
  empresaId: string;
  flags: Record<string, unknown> | null;
}) {
  const qc = useQueryClient();
  const salvas = useMemo(() => lerMontadoras(flags), [flags]);
  const [lista, setLista] = useState<Montadora[]>(salvas);
  const [notas, setNotas] = useState<NotaDeFornecedor[] | null>(null);
  const [analisando, setAnalisando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [busca, setBusca] = useState("");
  const [novoCnpj, setNovoCnpj] = useState("");
  const [novoNome, setNovoNome] = useState("");

  useEffect(() => setLista(salvas), [salvas]);

  const alterada =
    JSON.stringify(lista.map((m) => m.cnpj_raiz).sort()) !==
    JSON.stringify(salvas.map((m) => m.cnpj_raiz).sort());

  const fornecedores = useMemo(
    () => (notas ? agruparFornecedores(notas, lista) : []),
    [notas, lista],
  );
  const filtrados = useMemo(() => {
    const t = busca.trim().toUpperCase();
    const d = t.replace(/\D/g, "");
    return fornecedores.filter(
      (f) => !t || f.nome.toUpperCase().includes(t) || (d && f.cnpjs.some((c) => c.includes(d))),
    );
  }, [fornecedores, busca]);
  const sugeridas = fornecedores.filter((f) => f.sugerida && !f.cadastrada);

  async function analisar() {
    setAnalisando(true);
    try {
      setNotas(await carregarNotasDeFornecedores(supabase, empresaId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível analisar os fornecedores");
    } finally {
      setAnalisando(false);
    }
  }

  const marcar = (f: Pick<Fornecedor, "cnpj_raiz" | "nome">) =>
    setLista((l) =>
      l.some((m) => m.cnpj_raiz === f.cnpj_raiz)
        ? l
        : [...l, { cnpj_raiz: f.cnpj_raiz, nome: f.nome }],
    );
  const desmarcar = (raiz: string) => setLista((l) => l.filter((m) => m.cnpj_raiz !== raiz));

  const raizNova = novoCnpj.replace(/\D/g, "").slice(0, 8);
  function adicionarManual() {
    if (raizNova.length !== 8) return;
    marcar({ cnpj_raiz: raizNova, nome: novoNome.trim() });
    setNovoCnpj("");
    setNovoNome("");
  }

  async function salvar() {
    setSalvando(true);
    try {
      await salvarMontadoras(supabase, empresaId, lista);
      await qc.invalidateQueries({ queryKey: ["perfis-fiscais", empresaId] });
      await qc.invalidateQueries({ queryKey: ["perfil-fiscal", empresaId] });
      toast.success("Montadoras salvas", {
        description: "Valem nos próximos cálculos e recálculos das notas desta empresa.",
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Factory className="h-4 w-4" /> Montadoras (origem da mercadoria)
          </h3>
          <p className="mt-0.5 max-w-2xl text-xs text-muted-foreground">
            Notas desses fornecedores, em qualquer filial, usam a MVA de montadora nos NCMs que têm
            essa MVA (ex.: autopeças, Prot. ICMS 41/2008). As demais notas usam a MVA dos demais
            fornecedores.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={analisar} disabled={analisando}>
            {analisando ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="mr-1.5 h-3.5 w-3.5" />
            )}
            {notas ? "Analisar de novo" : "Analisar fornecedores"}
          </Button>
          <Button size="sm" onClick={salvar} disabled={!alterada || salvando}>
            {salvando && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Salvar montadoras
          </Button>
        </div>
      </div>

      <div className="space-y-4 p-5">
        <div className="flex flex-wrap gap-1.5">
          {lista.length === 0 ? (
            <span className="text-sm text-muted-foreground">
              Nenhuma montadora cadastrada: todas as notas usam a MVA dos demais fornecedores.
            </span>
          ) : (
            lista.map((m) => (
              <Badge key={m.cnpj_raiz} variant="secondary" className="gap-1.5 py-1">
                <span>{m.nome || "Sem nome"}</span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {fmtRaiz(m.cnpj_raiz)}
                </span>
                <button
                  type="button"
                  aria-label={`Remover ${m.nome || m.cnpj_raiz}`}
                  onClick={() => desmarcar(m.cnpj_raiz)}
                  className="rounded-sm hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <Input
            aria-label="CNPJ da montadora"
            className="w-48"
            placeholder="CNPJ (ou os 8 primeiros dígitos)"
            value={novoCnpj}
            onChange={(e) => setNovoCnpj(e.target.value)}
          />
          <Input
            aria-label="Nome da montadora"
            className="w-64"
            placeholder="Nome"
            value={novoNome}
            onChange={(e) => setNovoNome(e.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={adicionarManual}
            disabled={raizNova.length !== 8}
          >
            <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar
          </Button>
        </div>

        {notas && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {fornecedores.length} fornecedor(es) em {notas.length} nota(s) das auditorias
                salvas.
                {sugeridas.length > 0 &&
                  ` ${sugeridas.length} com nome de montadora ainda não marcado(s).`}
              </p>
              <div className="flex gap-2">
                {sugeridas.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => sugeridas.forEach(marcar)}>
                    <Sparkles className="mr-1.5 h-3.5 w-3.5" /> Marcar as sugeridas
                  </Button>
                )}
                <Input
                  aria-label="Buscar fornecedor"
                  className="h-8 w-56"
                  placeholder="Buscar nome ou CNPJ"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                />
              </div>
            </div>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fornecedor</TableHead>
                    <TableHead>CNPJ (raiz)</TableHead>
                    <TableHead className="text-right">Notas</TableHead>
                    <TableHead className="text-right">Valor</TableHead>
                    <TableHead className="w-40" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtrados.slice(0, MAX_LINHAS).map((f) => (
                    <TableRow key={f.cnpj_raiz}>
                      <TableCell className="text-sm">
                        {f.nome || "Sem nome"}
                        {f.sugerida && !f.cadastrada && (
                          <Badge
                            variant="outline"
                            className="ml-2 border-amber-500/50 text-[10px] text-amber-700"
                          >
                            parece montadora
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {fmtRaiz(f.cnpj_raiz)}
                        {f.cnpjs.length > 1 && (
                          <span className="ml-1 text-muted-foreground">
                            ({f.cnpjs.length} filiais)
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{f.notas}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {formatBRL(f.valor)}
                      </TableCell>
                      <TableCell className="text-right">
                        {f.cadastrada ? (
                          <Button size="sm" variant="ghost" onClick={() => desmarcar(f.cnpj_raiz)}>
                            Desmarcar
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => marcar(f)}>
                            É montadora
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {filtrados.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                        Nenhum fornecedor encontrado.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            {filtrados.length > MAX_LINHAS && (
              <p className="text-xs text-muted-foreground">
                Mostrando {MAX_LINHAS} de {filtrados.length}. Use a busca para achar os outros.
              </p>
            )}
          </div>
        )}
        {alterada && <p className="text-xs text-amber-700">Alterações não salvas.</p>}
      </div>
    </div>
  );
}

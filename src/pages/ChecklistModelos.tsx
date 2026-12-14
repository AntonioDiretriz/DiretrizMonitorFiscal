import { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { FileSpreadsheet, ListChecks, Pencil, Plus, Trash2, Zap } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useRotinas } from "@/hooks/useRotinas";
import {
  useChecklistModelos, useSalvarChecklistModelo, useExcluirChecklistModelo, usePodeGerirChecklists,
  erroChecklist, type ChecklistModelo, type ChecklistModeloInput,
} from "@/hooks/useChecklistModelos";

const NAVY = "#10143D";
const DEPARTAMENTOS = ["Fiscal", "Contábil", "DP", "Legalização", "Financeiro", "Gestão"];
const SEM_DEPTO = "_nenhum";

type Rascunho = { id?: string; nome: string; tipo_rotina: string; departamento: string; ativo: boolean; itensTexto: string };
const vazio: Rascunho = { nome: "", tipo_rotina: "", departamento: SEM_DEPTO, ativo: true, itensTexto: "" };

type Importado = { nome: string; tipo_rotina: string | null; itens: string[] };

const norm = (s: unknown) => String(s ?? "").trim();
const chave = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Lê a planilha. Aceita:
 *  - colunas "Checklist" (ou Modelo/Rotina/Obrigação) + "Item" (ou Tarefa/Etapa/Passo/Atividade) [+ "Tipo"]:
 *    vários modelos; célula de checklist vazia repete o de cima (células mescladas);
 *  - sem coluna de checklist: a 1ª coluna (ou a coluna de item) vira os itens de um modelo só.
 */
function lerPlanilha(buf: ArrayBuffer, nomePadrao: string): Importado[] {
  const wb = XLSX.read(buf, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const linhas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: "" });
  if (linhas.length === 0) return [];

  const cab = (linhas[0] as unknown[]).map(c => chave(norm(c)));
  const achar = (re: RegExp) => cab.findIndex(c => re.test(c));
  const colModelo = achar(/^(checklist|modelo|rotina|obrigacao|lista)/);
  const colItem = achar(/^(item|tarefa|etapa|passo|atividade|descricao|acao)/);
  const colTipo = achar(/^tipo/);
  const temCabecalho = colModelo >= 0 || colItem >= 0 || colTipo >= 0;
  const corpo = temCabecalho ? linhas.slice(1) : linhas;
  const iItem = colItem >= 0 ? colItem : (colModelo === 0 ? 1 : 0);

  const mapa = new Map<string, Importado>();
  let atual = nomePadrao;
  let tipoAtual: string | null = null;
  for (const l of corpo as unknown[][]) {
    if (colModelo >= 0 && norm(l[colModelo])) { atual = norm(l[colModelo]); tipoAtual = null; }
    if (colTipo >= 0 && norm(l[colTipo])) tipoAtual = norm(l[colTipo]).toLowerCase();
    const item = norm(l[iItem]);
    if (!item) continue;
    const k = chave(atual);
    const m = mapa.get(k) ?? { nome: atual, tipo_rotina: null, itens: [] };
    if (tipoAtual && !m.tipo_rotina) m.tipo_rotina = tipoAtual;
    if (!m.itens.some(i => chave(i) === chave(item))) m.itens.push(item);
    mapa.set(k, m);
  }
  return [...mapa.values()];
}

export default function ChecklistModelos() {
  const { toast } = useToast();
  const podeGerir = usePodeGerirChecklists();
  const { data: modelos = [], isLoading, error } = useChecklistModelos();
  const { data: rotinas = [] } = useRotinas();
  const salvar = useSalvarChecklistModelo();
  const excluir = useExcluirChecklistModelo();

  const [editando, setEditando] = useState<Rascunho | null>(null);
  const [apagar, setApagar] = useState<ChecklistModelo | null>(null);
  const [importados, setImportados] = useState<Importado[] | null>(null);
  const [importando, setImportando] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);

  const tiposConhecidos = useMemo(
    () => [...new Set(rotinas.map(r => r.tipo).filter(Boolean))].sort(),
    [rotinas],
  );

  function abrir(m?: ChecklistModelo) {
    setEditando(m
      ? { id: m.id, nome: m.nome, tipo_rotina: m.tipo_rotina ?? "", departamento: m.departamento ?? SEM_DEPTO, ativo: m.ativo, itensTexto: m.itens.map(i => i.nome).join("\n") }
      : { ...vazio });
  }

  function paraInput(r: Rascunho): ChecklistModeloInput {
    return {
      id: r.id, nome: r.nome, tipo_rotina: r.tipo_rotina || null,
      departamento: r.departamento === SEM_DEPTO ? null : r.departamento,
      ativo: r.ativo, itens: r.itensTexto.split("\n"),
    };
  }

  async function gravar() {
    if (!editando) return;
    if (!editando.nome.trim()) { toast({ title: "Dê um nome ao checklist.", variant: "destructive" }); return; }
    if (!editando.itensTexto.trim()) { toast({ title: "Inclua ao menos um item.", variant: "destructive" }); return; }
    try {
      await salvar.mutateAsync(paraInput(editando));
      toast({ title: "Checklist salvo" });
      setEditando(null);
    } catch (err: any) {
      const dup = /uq_checklist_modelo_tipo|duplicate key/i.test(err?.message ?? "");
      toast({
        title: "Erro ao salvar",
        description: dup ? "Já existe um checklist automático ativo para esse tipo de tarefa." : erroChecklist(err),
        variant: "destructive",
      });
    }
  }

  async function escolherArquivo(f: File | undefined) {
    if (!f) return;
    try {
      const lidos = lerPlanilha(await f.arrayBuffer(), f.name.replace(/\.[^.]+$/, ""));
      if (lidos.length === 0) { toast({ title: "Nenhum item encontrado na planilha.", variant: "destructive" }); return; }
      setImportados(lidos);
    } catch (err: any) {
      toast({ title: "Não consegui ler a planilha", description: err.message, variant: "destructive" });
    } finally {
      if (arquivo.current) arquivo.current.value = "";
    }
  }

  /** Modelo com o mesmo nome ganha só os itens que faltam; os demais são criados. */
  async function confirmarImportacao() {
    if (!importados) return;
    setImportando(true);
    let criados = 0, atualizados = 0;
    try {
      for (const imp of importados) {
        const existente = modelos.find(m => chave(m.nome) === chave(imp.nome));
        if (existente) {
          const faltam = imp.itens.filter(i => !existente.itens.some(e => chave(e.nome) === chave(i)));
          if (faltam.length === 0) continue;
          await salvar.mutateAsync({
            id: existente.id, nome: existente.nome, tipo_rotina: existente.tipo_rotina,
            departamento: existente.departamento, ativo: existente.ativo,
            itens: [...existente.itens.map(i => i.nome), ...faltam],
          });
          atualizados++;
        } else {
          await salvar.mutateAsync({ nome: imp.nome, tipo_rotina: imp.tipo_rotina, departamento: null, ativo: true, itens: imp.itens });
          criados++;
        }
      }
      toast({ title: "Importação concluída", description: `${criados} criado(s), ${atualizados} atualizado(s).` });
      setImportados(null);
    } catch (err: any) {
      toast({ title: "Erro na importação", description: erroChecklist(err), variant: "destructive" });
    } finally {
      setImportando(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: NAVY }}>Checklists</h1>
          <p className="text-sm text-muted-foreground">
            Modelos de checklist do escritório. Ligados a um tipo de tarefa, entram sozinhos em toda tarefa nova desse tipo.
          </p>
        </div>
        {podeGerir && (
          <div className="flex gap-2">
            <input ref={arquivo} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={e => escolherArquivo(e.target.files?.[0])} />
            <Button variant="outline" onClick={() => arquivo.current?.click()}>
              <FileSpreadsheet className="h-4 w-4 mr-2" />Importar planilha
            </Button>
            <Button onClick={() => abrir()} style={{ backgroundColor: NAVY }} className="text-white">
              <Plus className="h-4 w-4 mr-2" />Novo checklist
            </Button>
          </div>
        )}
      </div>

      {error && <Card><CardContent className="py-6 text-sm text-destructive">{erroChecklist(error)}</CardContent></Card>}
      {isLoading && <p className="text-sm text-muted-foreground text-center py-10">Carregando...</p>}
      {!isLoading && !error && modelos.length === 0 && (
        <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">
          Nenhum checklist ainda. {podeGerir ? "Crie um ou importe de uma planilha." : "Peça a um administrador para criar."}
        </CardContent></Card>
      )}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {modelos.map(m => (
          <Card key={m.id} className={m.ativo ? "" : "opacity-60"}>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold truncate" style={{ color: NAVY }}>{m.nome}</p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {m.tipo_rotina && <Badge variant="outline" className="gap-1"><Zap className="h-3 w-3" />automático: {m.tipo_rotina}</Badge>}
                    {m.departamento && <Badge variant="secondary">{m.departamento}</Badge>}
                    {!m.ativo && <Badge variant="outline">inativo</Badge>}
                  </div>
                </div>
                {podeGerir && (
                  <div className="flex shrink-0">
                    <Button size="icon" variant="ghost" className="h-8 w-8" title="Editar" onClick={() => abrir(m)}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" title="Excluir" onClick={() => setApagar(m)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                )}
              </div>
              <ol className="text-sm space-y-0.5 list-decimal list-inside text-muted-foreground max-h-40 overflow-y-auto">
                {m.itens.map(i => <li key={i.id ?? i.ordem} className="truncate">{i.nome}</li>)}
              </ol>
              <p className="text-xs text-muted-foreground flex items-center gap-1"><ListChecks className="h-3.5 w-3.5" />{m.itens.length} itens</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Editor */}
      <Dialog open={!!editando} onOpenChange={o => !o && setEditando(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle style={{ color: NAVY }}>{editando?.id ? "Editar checklist" : "Novo checklist"}</DialogTitle>
          </DialogHeader>
          {editando && (
            <div className="space-y-4">
              <div>
                <Label>Nome *</Label>
                <Input value={editando.nome} onChange={e => setEditando({ ...editando, nome: e.target.value })} placeholder="Ex: Fechamento Fiscal" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Tipo de tarefa (automático)</Label>
                  <Input
                    list="tipos-rotina" value={editando.tipo_rotina}
                    onChange={e => setEditando({ ...editando, tipo_rotina: e.target.value })}
                    placeholder="Ex: pgdas (opcional)"
                  />
                  <datalist id="tipos-rotina">{tiposConhecidos.map(t => <option key={t} value={t} />)}</datalist>
                </div>
                <div>
                  <Label>Departamento</Label>
                  <Select value={editando.departamento} onValueChange={v => setEditando({ ...editando, departamento: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SEM_DEPTO}>—</SelectItem>
                      {DEPARTAMENTOS.map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                Com tipo preenchido, toda tarefa nova desse tipo já nasce com este checklist. Sem tipo, ele é aplicado à mão.
              </p>
              <div>
                <Label>Itens * <span className="font-normal text-muted-foreground">(um por linha, na ordem de execução)</span></Label>
                <Textarea
                  rows={9} value={editando.itensTexto}
                  onChange={e => setEditando({ ...editando, itensTexto: e.target.value })}
                  placeholder={"Baixar XMLs de entrada\nConferir notas de saída\nApurar impostos\nEmitir guia"}
                />
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={editando.ativo} onCheckedChange={v => setEditando({ ...editando, ativo: v })} id="ativo" />
                <Label htmlFor="ativo">Ativo</Label>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button onClick={gravar} disabled={salvar.isPending} style={{ backgroundColor: NAVY }} className="text-white">
              {salvar.isPending ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Prévia da importação */}
      <Dialog open={!!importados} onOpenChange={o => !o && !importando && setImportados(null)}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle style={{ color: NAVY }}>Importar checklists</DialogTitle>
            <DialogDescription>
              Confira antes de gravar. Checklist com o mesmo nome de um existente só ganha os itens que faltam.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {importados?.map(imp => {
              const existe = modelos.some(m => chave(m.nome) === chave(imp.nome));
              return (
                <div key={imp.nome} className="rounded-lg border p-3">
                  <div className="flex items-center gap-2 mb-1">
                    <p className="font-semibold text-sm flex-1 truncate">{imp.nome}</p>
                    {imp.tipo_rotina && <Badge variant="outline">tipo: {imp.tipo_rotina}</Badge>}
                    <Badge variant={existe ? "secondary" : "default"}>{existe ? "completar existente" : "novo"}</Badge>
                  </div>
                  <ol className="text-xs text-muted-foreground list-decimal list-inside space-y-0.5">
                    {imp.itens.map(i => <li key={i}>{i}</li>)}
                  </ol>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={importando} onClick={() => setImportados(null)}>Cancelar</Button>
            <Button onClick={confirmarImportacao} disabled={importando} style={{ backgroundColor: NAVY }} className="text-white">
              {importando ? "Importando..." : `Importar ${importados?.length ?? 0} checklist(s)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!apagar} onOpenChange={o => !o && setApagar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir checklist?</AlertDialogTitle>
            <AlertDialogDescription>
              O modelo <strong>{apagar?.nome}</strong> será excluído. As tarefas que já receberam os itens continuam com eles.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!apagar) return;
                try { await excluir.mutateAsync(apagar.id); toast({ title: "Checklist excluído" }); }
                catch (err: any) { toast({ title: "Erro ao excluir", description: erroChecklist(err), variant: "destructive" }); }
                setApagar(null);
              }}
            >Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

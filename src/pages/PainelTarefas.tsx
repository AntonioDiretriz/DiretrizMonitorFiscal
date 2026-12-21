import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO, startOfMonth, endOfMonth, isToday, startOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  Building2, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, Clock,
  AlertTriangle, ListChecks, ClipboardList, User,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useRotinas, type Rotina, type RotinaTarefa } from "@/hooks/useRotinas";
import RotinaDetalhe, { StatusBadge } from "@/pages/RotinaDetalhe";

const NAVY  = "#10143D";
const RED   = "#ED3237";
const GREEN = "#22c55e";
const AMBER = "#f59e0b";

/** Status que contam como "baixada" (fora do saldo a fazer). */
const FINALIZADAS = ["concluida", "nao_aplicavel", "cancelada"];
const TODOS = "_todos";
const SEM_RESP = "_sem_responsavel";

type Visao = "empresa" | "calendario";
type Grupo = { chave: string; titulo: string; subtitulo?: string; destaque?: "atraso" | "hoje"; rotinas: Rotina[] };

const finalizada = (r: Rotina) => FINALIZADAS.includes(r.status);
const atrasada = (r: Rotina, hoje: Date) => !finalizada(r) && parseISO(r.data_vencimento) < hoje;

/** Itens de checklist (rotinas_tarefas) de várias rotinas de uma vez, em lotes. */
function useChecklists(rotinaIds: string[]) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["rotinas_tarefas", "painel", rotinaIds],
    queryFn: async () => {
      const porRotina: Record<string, RotinaTarefa[]> = {};
      for (let i = 0; i < rotinaIds.length; i += 100) {
        const lote = rotinaIds.slice(i, i + 100);
        const { data, error } = await (supabase as any)
          .from("rotinas_tarefas").select("*").in("rotina_id", lote).order("ordem");
        if (error) throw error;
        for (const t of (data ?? []) as RotinaTarefa[]) (porRotina[t.rotina_id] ??= []).push(t);
      }
      return porRotina;
    },
    enabled: !!user && rotinaIds.length > 0,
  });
}

export default function PainelTarefas() {
  const { user, isAdmin, perfilId, ownerUserId } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: todas = [], isLoading } = useRotinas();

  const [mes, setMes] = useState(format(new Date(), "yyyy-MM"));
  const [visao, setVisao] = useState<Visao>("empresa");
  const [responsavel, setResponsavel] = useState(TODOS);
  const [equipe, setEquipe] = useState<{ id: string; nome: string }[]>([]);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [detalheId, setDetalheId] = useState<string | null>(null);
  const [baixaLote, setBaixaLote] = useState<Grupo | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!user || !isAdmin) return;
    supabase.from("usuarios_perfil").select("id, nome").eq("escritorio_owner_id", ownerUserId ?? user.id).order("nome")
      .then(({ data }) => setEquipe((data ?? []) as { id: string; nome: string }[]));
  }, [user, isAdmin, ownerUserId]);

  const hoje = startOfDay(new Date());
  const inicio = startOfMonth(parseISO(mes + "-01"));
  const fim = endOfMonth(inicio);

  // Administrador vê todas (com filtro por responsável); demais usuários, só o próprio painel.
  const rotinas = useMemo(() => {
    let lista = todas.filter(r => {
      const v = parseISO(r.data_vencimento);
      const noMes = v >= inicio && v <= fim;
      const atrasoAnterior = v < inicio && !finalizada(r); // saldo que vem de meses anteriores
      return noMes || atrasoAnterior;
    });
    if (!isAdmin) {
      lista = lista.filter(r =>
        (perfilId && (r.responsavel_id === perfilId || r.revisor_id === perfilId)) || r.criado_por === user?.id);
    }
    else if (responsavel === SEM_RESP) lista = lista.filter(r => !r.responsavel_id);
    else if (responsavel !== TODOS) lista = lista.filter(r => r.responsavel_id === responsavel);
    return lista.sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento));
  }, [todas, mes, isAdmin, perfilId, responsavel, user?.id]);

  const ids = useMemo(() => rotinas.map(r => r.id), [rotinas]);
  const { data: checklists = {} } = useChecklists(ids);

  const saldo = useMemo(() => {
    const concluidas = rotinas.filter(finalizada).length;
    const atrasadas = rotinas.filter(r => atrasada(r, hoje)).length;
    const anteriores = rotinas.filter(r => parseISO(r.data_vencimento) < inicio).length;
    return {
      total: rotinas.length, concluidas, atrasadas, anteriores,
      aFazer: rotinas.length - concluidas,
      pct: rotinas.length ? Math.round((concluidas / rotinas.length) * 100) : 0,
    };
  }, [rotinas]);

  const grupos: Grupo[] = useMemo(() => {
    const mapa = new Map<string, Grupo>();
    for (const r of rotinas) {
      let g: Grupo;
      if (visao === "empresa") {
        const chave = r.empresa_id ?? "_avulsa";
        g = mapa.get(chave) ?? { chave, titulo: r.empresas?.razao_social ?? "Tarefas avulsas (sem empresa)", rotinas: [] };
      } else {
        const d = parseISO(r.data_vencimento);
        const passado = d < hoje;
        const chave = passado ? "_atrasadas" : r.data_vencimento;
        g = mapa.get(chave) ?? (passado
          ? { chave, titulo: "Vencidas", subtitulo: "antes de hoje", destaque: "atraso", rotinas: [] }
          : {
              chave,
              titulo: format(d, "EEEE, dd/MM", { locale: ptBR }),
              subtitulo: isToday(d) ? "hoje" : undefined,
              destaque: isToday(d) ? "hoje" : undefined,
              rotinas: [],
            });
      }
      g.rotinas.push(r);
      mapa.set(g.chave, g);
    }
    const lista = [...mapa.values()];
    if (visao === "empresa") {
      // Empresas com mais pendências primeiro; avulsas no fim.
      lista.sort((a, b) => {
        if (a.chave === "_avulsa") return 1;
        if (b.chave === "_avulsa") return -1;
        const pa = a.rotinas.filter(r => !finalizada(r)).length;
        const pb = b.rotinas.filter(r => !finalizada(r)).length;
        return pb - pa || a.titulo.localeCompare(b.titulo);
      });
    } else {
      lista.sort((a, b) => (a.chave === "_atrasadas" ? -1 : b.chave === "_atrasadas" ? 1 : a.chave.localeCompare(b.chave)));
    }
    return lista;
  }, [rotinas, visao]);

  function alternarAberto(id: string) {
    setAbertos(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  async function registrarComentario(rotinaIds: string[], mensagem: string) {
    if (!user || rotinaIds.length === 0) return;
    await (supabase as any).from("rotinas_comentarios").insert(
      rotinaIds.map(id => ({ rotina_id: id, user_id: user.id, mensagem, tipo: "status_change" })),
    );
  }

  /** Dá baixa (conclui) ou reabre rotinas. */
  async function definirBaixa(lista: Rotina[], concluir: boolean) {
    const alvo = lista.filter(r => (concluir ? !finalizada(r) : r.status === "concluida")).map(r => r.id);
    if (alvo.length === 0) return;
    setSalvando(true);
    try {
      const patch = concluir
        ? { status: "concluida", etapa: "concluido" }
        : { status: "em_preparacao", etapa: "preparar" };
      const { error } = await (supabase as any).from("rotinas").update(patch).in("id", alvo);
      if (error) throw error;
      await registrarComentario(alvo, concluir ? "Baixa pelo Painel de Tarefas" : "Reaberta pelo Painel de Tarefas");
      await qc.invalidateQueries({ queryKey: ["rotinas"] });
      toast({ title: concluir ? `${alvo.length} tarefa${alvo.length > 1 ? "s" : ""} baixada${alvo.length > 1 ? "s" : ""}` : "Tarefa reaberta" });
    } catch (err: any) {
      toast({ title: "Erro ao atualizar", description: err.message, variant: "destructive" });
    } finally {
      setSalvando(false);
    }
  }

  async function alternarItem(t: RotinaTarefa) {
    const novo = t.status === "concluida" ? "em_andamento" : "concluida";
    const { error } = await (supabase as any).from("rotinas_tarefas").update({
      status: novo,
      data_conclusao: novo === "concluida" ? new Date().toISOString() : null,
    }).eq("id", t.id);
    if (error) { toast({ title: "Erro no checklist", description: error.message, variant: "destructive" }); return; }
    qc.invalidateQueries({ queryKey: ["rotinas_tarefas"] });
  }

  const detalhe = detalheId ? todas.find(r => r.id === detalheId) ?? null : null;

  const kpis = [
    { label: "A fazer",    valor: saldo.aFazer,     icon: Clock,         cor: AMBER, extra: saldo.anteriores ? `${saldo.anteriores} de meses anteriores` : undefined },
    { label: "Em atraso",  valor: saldo.atrasadas,  icon: AlertTriangle, cor: RED },
    { label: "Concluídas", valor: saldo.concluidas, icon: CheckCircle2,  cor: GREEN },
    { label: "Total",      valor: saldo.total,      icon: ClipboardList, cor: NAVY },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: NAVY }}>Painel de Tarefas</h1>
          <p className="text-sm text-muted-foreground">
            {isAdmin ? "Tarefas de toda a equipe: dê baixa por empresa ou pelo calendário" : "Suas tarefas: dê baixa por empresa ou pelo calendário"}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <Label className="text-xs text-muted-foreground">Competência (vencimento)</Label>
            <Input type="month" value={mes} onChange={e => e.target.value && setMes(e.target.value)} className="h-9 w-44" />
          </div>
          {isAdmin && (
            <div>
              <Label className="text-xs text-muted-foreground">Responsável</Label>
              <Select value={responsavel} onValueChange={setResponsavel}>
                <SelectTrigger className="h-9 w-52"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Toda a equipe</SelectItem>
                  <SelectItem value={SEM_RESP}>Sem responsável</SelectItem>
                  {equipe.map(u => <SelectItem key={u.id} value={u.id}>{u.nome}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex gap-1 p-1 bg-muted rounded-lg h-9 items-center">
            {([["empresa", "Por empresa", Building2], ["calendario", "Por calendário", CalendarDays]] as const).map(([v, rotulo, Icone]) => (
              <button
                key={v}
                onClick={() => setVisao(v)}
                className={`flex items-center gap-1.5 px-3 py-1 rounded text-sm font-medium transition-all ${visao === v ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                <Icone className="h-3.5 w-3.5" />{rotulo}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Saldo */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {kpis.map(k => (
          <Card key={k.label}>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="rounded-lg p-2" style={{ backgroundColor: k.cor + "15" }}>
                <k.icon className="h-5 w-5" style={{ color: k.cor }} />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <p className="text-2xl font-bold leading-tight" style={{ color: k.cor }}>{k.valor}</p>
                {k.extra && <p className="text-[11px] text-muted-foreground truncate">{k.extra}</p>}
              </div>
            </CardContent>
          </Card>
        ))}
        <Card className="col-span-2 lg:col-span-1">
          <CardContent className="p-4 space-y-2">
            <p className="text-xs text-muted-foreground">Progresso do mês</p>
            <p className="text-2xl font-bold leading-tight" style={{ color: NAVY }}>{saldo.pct}%</p>
            <Progress value={saldo.pct} className="h-2" />
          </CardContent>
        </Card>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground text-center py-10">Carregando tarefas...</p>}
      {!isLoading && rotinas.length === 0 && (
        <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">Nenhuma tarefa neste mês.</CardContent></Card>
      )}

      {/* Grupos */}
      <div className="space-y-3">
        {grupos.map(g => {
          const feitas = g.rotinas.filter(finalizada).length;
          const pendentes = g.rotinas.length - feitas;
          const atrasadasG = g.rotinas.filter(r => atrasada(r, hoje)).length;
          const pct = Math.round((feitas / g.rotinas.length) * 100);
          const corTitulo = g.destaque === "atraso" ? RED : g.destaque === "hoje" ? AMBER : NAVY;
          return (
            <Card key={g.chave}>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b">
                {visao === "empresa"
                  ? <Building2 className="h-4 w-4 shrink-0" style={{ color: corTitulo }} />
                  : <CalendarDays className="h-4 w-4 shrink-0" style={{ color: corTitulo }} />}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-sm truncate first-letter:uppercase" style={{ color: corTitulo }}>
                    {g.titulo}
                    {g.subtitulo && <span className="ml-2 text-xs font-normal text-muted-foreground">({g.subtitulo})</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {feitas}/{g.rotinas.length} concluídas
                    {atrasadasG > 0 && <span className="ml-2 font-semibold" style={{ color: RED }}>{atrasadasG} em atraso</span>}
                  </p>
                </div>
                <Progress value={pct} className="h-2 w-32 hidden sm:block" />
                <Button
                  size="sm" variant="outline" disabled={pendentes === 0 || salvando}
                  onClick={() => setBaixaLote(g)}
                >
                  <CheckCircle2 className="h-4 w-4 mr-1.5" />
                  {pendentes === 0 ? "Tudo baixado" : `Dar baixa em todas (${pendentes})`}
                </Button>
              </div>

              <CardContent className="p-0 divide-y">
                {g.rotinas.map(r => {
                  const itens = checklists[r.id] ?? [];
                  const itensFeitos = itens.filter(t => t.status === "concluida").length;
                  const aberto = abertos.has(r.id);
                  const feita = finalizada(r);
                  const atraso = atrasada(r, hoje);
                  return (
                    <div key={r.id} className={feita ? "bg-muted/30" : ""}>
                      <div className="flex items-center gap-3 px-4 py-2.5">
                        <Checkbox
                          checked={feita}
                          disabled={salvando || (feita && r.status !== "concluida")}
                          onCheckedChange={v => definirBaixa([r], v === true)}
                          title={feita ? "Reabrir tarefa" : "Dar baixa"}
                          aria-label={feita ? `Reabrir ${r.titulo}` : `Dar baixa em ${r.titulo}`}
                        />
                        <button className="min-w-0 flex-1 text-left" onClick={() => setDetalheId(r.id)}>
                          <p className={`text-sm font-medium truncate ${feita ? "line-through text-muted-foreground" : ""}`}>{r.titulo}</p>
                          <p className="text-xs text-muted-foreground truncate">
                            {visao === "calendario"
                              ? (r.empresas?.razao_social ?? "Tarefa avulsa")
                              : `Vence ${format(parseISO(r.data_vencimento), "dd/MM/yyyy")}`}
                            {isAdmin && (
                              <span className="ml-2 inline-flex items-center gap-1">
                                <User className="h-3 w-3" />{r.responsavel?.nome ?? "Sem responsável"}
                              </span>
                            )}
                          </p>
                        </button>
                        {atraso && <span className="text-[11px] font-semibold shrink-0" style={{ color: RED }}>em atraso</span>}
                        <button
                          onClick={() => alternarAberto(r.id)}
                          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground shrink-0"
                          title="Checklist"
                        >
                          <ListChecks className="h-3.5 w-3.5" />
                          {itens.length > 0 ? `${itensFeitos}/${itens.length}` : "—"}
                          {aberto ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </button>
                        <div className="shrink-0 hidden md:block"><StatusBadge status={r.status} /></div>
                      </div>
                      {aberto && (
                        <div className="pl-12 pr-4 pb-3 space-y-1.5">
                          {itens.length === 0 && (
                            <p className="text-xs text-muted-foreground">
                              Sem checklist. <button className="underline" onClick={() => setDetalheId(r.id)}>Abrir a tarefa</button> para adicionar itens.
                            </p>
                          )}
                          {itens.map(t => (
                            <label key={t.id} className="flex items-center gap-2 text-sm cursor-pointer">
                              <Checkbox checked={t.status === "concluida"} onCheckedChange={() => alternarItem(t)} />
                              <span className={t.status === "concluida" ? "line-through text-muted-foreground" : ""}>{t.nome}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <AlertDialog open={!!baixaLote} onOpenChange={o => !o && setBaixaLote(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Dar baixa em todas?</AlertDialogTitle>
            <AlertDialogDescription>
              {baixaLote && <>As {baixaLote.rotinas.filter(r => !finalizada(r)).length} tarefas pendentes de <strong>{baixaLote.titulo}</strong> serão marcadas como concluídas. Dá para reabrir uma a uma depois.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              style={{ backgroundColor: NAVY }}
              onClick={() => { if (baixaLote) definirBaixa(baixaLote.rotinas, true); setBaixaLote(null); }}
            >
              Dar baixa
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {detalhe && (
        <RotinaDetalhe
          rotina={detalhe}
          onClose={() => { setDetalheId(null); qc.invalidateQueries({ queryKey: ["rotinas_tarefas"] }); }}
          onUpdated={() => {}}
        />
      )}
    </div>
  );
}

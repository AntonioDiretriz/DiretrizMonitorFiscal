import { useState, useMemo, useEffect } from "react";
import { format, addMonths, subMonths, startOfMonth, endOfMonth, eachDayOfInterval, getDay, isToday } from "date-fns";
import { ptBR } from "date-fns/locale";
import { ChevronLeft, ChevronRight, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRotinas, type Rotina } from "@/hooks/useRotinas";
import RotinaDetalhe, { StatusBadge } from "@/pages/RotinaDetalhe";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/dp/db";

const DIAS_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const FECHADAS = ["concluida", "cancelada", "nao_aplicavel"];
const SEM_RESP = "_sem";
// Cores fixas por colaborador (mesma pessoa = mesma cor em todo o calendário)
const CORES = ["#2563eb", "#7c3aed", "#0891b2", "#c2410c", "#4d7c0f", "#be185d", "#0f766e", "#a16207", "#4338ca", "#b91c1c"];

/** Prazo que a equipe precisa cumprir: interno, se houver; senão o vencimento. */
const prazoEfetivo = (r: Rotina) => (r.prazo_interno ?? r.data_vencimento_interno ?? r.data_vencimento).slice(0, 10);
const fechada = (r: Rotina) => FECHADAS.includes(r.status);
const iniciais = (nome: string) => nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();

type Pessoa = { id: string; nome: string; cor: string };

export default function CalendarioRotinas() {
  const { user } = useAuth();
  const { data: rotinas = [] } = useRotinas();
  const [mesAtual, setMesAtual] = useState(new Date());
  const [filterEmpresa, setFilterEmpresa] = useState("_todos");
  const [filterPessoa, setFilterPessoa] = useState("_todos");
  const [selectedRotinaId, setSelectedRotinaId] = useState<string | null>(null);
  const [lista, setLista] = useState<{ titulo: string; itens: Rotina[] } | null>(null);
  const [empresas, setEmpresas] = useState<{ id: string; razao_social: string }[]>([]);
  const [feriados, setFeriados] = useState<Record<string, string>>({});
  const hoje = format(new Date(), "yyyy-MM-dd");

  useEffect(() => {
    if (!user) return;
    supabase.from("empresas").select("id, razao_social").eq("ativa", true).order("razao_social")
      .then(({ data }) => setEmpresas(data ?? []));
  }, [user]);

  useEffect(() => {
    const ini = format(startOfMonth(mesAtual), "yyyy-MM-dd");
    const fim = format(endOfMonth(mesAtual), "yyyy-MM-dd");
    db.from("feriados_nacionais").select("data, nome").gte("data", ini).lte("data", fim)
      .then(({ data }) => setFeriados(Object.fromEntries(((data ?? []) as { data: string; nome: string }[]).map((f) => [f.data, f.nome]))));
  }, [mesAtual]);

  const selectedRotina = useMemo(() => rotinas.find((r) => r.id === selectedRotinaId) ?? null, [rotinas, selectedRotinaId]);

  // Equipe (a partir das próprias rotinas), com cor fixa por pessoa
  const pessoas = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rotinas) m.set(r.responsavel_id ?? SEM_RESP, r.responsavel?.nome ?? "Sem responsável");
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, nome], i): Pessoa => ({ id, nome, cor: id === SEM_RESP ? "#6b7280" : CORES[i % CORES.length] }));
  }, [rotinas]);
  const pessoaDe = useMemo(() => new Map(pessoas.map((p) => [p.id, p])), [pessoas]);

  const mesStart = startOfMonth(mesAtual);
  const mesEnd = endOfMonth(mesAtual);
  const dias = eachDayOfInterval({ start: mesStart, end: mesEnd });
  const ini = format(mesStart, "yyyy-MM-dd");
  const fim = format(mesEnd, "yyyy-MM-dd");

  const rotinasMes = useMemo(() => rotinas.filter((r) => {
    const p = prazoEfetivo(r);
    if (p < ini || p > fim) return false;
    if (filterEmpresa !== "_todos" && r.empresa_id !== filterEmpresa) return false;
    if (filterPessoa !== "_todos" && (r.responsavel_id ?? SEM_RESP) !== filterPessoa) return false;
    return true;
  }), [rotinas, ini, fim, filterEmpresa, filterPessoa]);

  const atrasada = (r: Rotina) => !fechada(r) && prazoEfetivo(r) < hoje;

  // dia → pessoa → rotinas
  const porDia = useMemo(() => {
    const m: Record<string, Map<string, Rotina[]>> = {};
    for (const r of rotinasMes) {
      const d = prazoEfetivo(r), p = r.responsavel_id ?? SEM_RESP;
      (m[d] ??= new Map()).set(p, [...(m[d].get(p) ?? []), r]);
    }
    return m;
  }, [rotinasMes]);

  // Resumo do mês por colaborador
  const resumo = useMemo(() => {
    const m = new Map<string, { total: number; abertas: number; atrasadas: number; concluidas: number }>();
    for (const r of rotinasMes) {
      const k = r.responsavel_id ?? SEM_RESP;
      const x = m.get(k) ?? { total: 0, abertas: 0, atrasadas: 0, concluidas: 0 };
      x.total++;
      if (r.status === "concluida") x.concluidas++;
      else if (!fechada(r)) { x.abertas++; if (atrasada(r)) x.atrasadas++; }
      m.set(k, x);
    }
    return [...m.entries()].map(([id, v]) => ({ pessoa: pessoaDe.get(id) ?? { id, nome: "—", cor: "#6b7280" }, ...v }))
      .sort((a, b) => b.atrasadas - a.atrasadas || b.abertas - a.abertas || a.pessoa.nome.localeCompare(b.pessoa.nome));
  }, [rotinasMes, pessoaDe]); // eslint-disable-line react-hooks/exhaustive-deps

  const kpi = {
    total: rotinasMes.length,
    abertas: rotinasMes.filter((r) => !fechada(r)).length,
    atrasadas: rotinasMes.filter(atrasada).length,
    concluidas: rotinasMes.filter((r) => r.status === "concluida").length,
  };
  const maxDia = Math.max(1, ...Object.values(porDia).map((m) => [...m.values()].reduce((s, l) => s + l.length, 0)));

  const abrirLista = (titulo: string, itens: Rotina[]) =>
    setLista({ titulo, itens: [...itens].sort((a, b) => Number(atrasada(b)) - Number(atrasada(a)) || a.titulo.localeCompare(b.titulo)) });

  return (
    <div className="flex-1 space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Calendário da equipe</h1>
          <p className="text-sm text-muted-foreground">Quantas rotinas cada colaborador tem por dia, pelo prazo interno (ou vencimento, se não houver).</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={filterPessoa} onValueChange={setFilterPessoa}>
            <SelectTrigger className="w-[220px]" aria-label="Filtrar colaborador"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="_todos">Toda a equipe</SelectItem>
              {pessoas.map((p) => <SelectItem key={p.id} value={p.id}>{p.nome}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filterEmpresa} onValueChange={setFilterEmpresa}>
            <SelectTrigger className="w-[220px]" aria-label="Filtrar empresa"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="_todos">Todas as empresas</SelectItem>
              {empresas.map((e) => <SelectItem key={e.id} value={e.id}>{e.razao_social}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {([
          ["No mês", kpi.total, "text-foreground"],
          ["Em aberto", kpi.abertas, "text-amber-600"],
          ["Atrasadas", kpi.atrasadas, "text-red-600"],
          ["Concluídas", kpi.concluidas, "text-emerald-600"],
        ] as const).map(([rotulo, n, cor]) => (
          <Card key={rotulo}><CardContent className="p-3 text-center">
            <p className={`text-2xl font-bold ${cor}`}>{n}</p>
            <p className="text-xs text-muted-foreground">{rotulo}</p>
          </CardContent></Card>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg capitalize">{format(mesAtual, "MMMM yyyy", { locale: ptBR })}</CardTitle>
              <div className="flex gap-2">
                <Button variant="outline" size="icon" aria-label="Mês anterior" onClick={() => setMesAtual((m) => subMonths(m, 1))}><ChevronLeft className="h-4 w-4" /></Button>
                <Button variant="outline" size="sm" onClick={() => setMesAtual(new Date())}>Hoje</Button>
                <Button variant="outline" size="icon" aria-label="Próximo mês" onClick={() => setMesAtual((m) => addMonths(m, 1))}><ChevronRight className="h-4 w-4" /></Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <div className="mb-2 grid grid-cols-7">
              {DIAS_SEMANA.map((d) => <div key={d} className="py-1 text-center text-xs font-semibold text-muted-foreground">{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border">
              {Array.from({ length: getDay(mesStart) }).map((_, i) => <div key={`b-${i}`} className="min-h-[96px] bg-muted/40" />)}
              {dias.map((dia) => {
                const key = format(dia, "yyyy-MM-dd");
                const grupos = porDia[key] ?? new Map<string, Rotina[]>();
                const todas = [...grupos.values()].flat();
                const dow = getDay(dia);
                const feriado = feriados[key];
                const temAtraso = todas.some(atrasada);
                const intensidade = todas.length / maxDia;
                return (
                  <div key={key} className={`flex min-h-[96px] flex-col gap-1 p-1.5 ${temAtraso ? "bg-red-50 dark:bg-red-950/30" : feriado ? "bg-purple-50 dark:bg-purple-950/30" : dow === 0 || dow === 6 ? "bg-muted/40" : "bg-card"}`}>
                    <div className="flex items-start justify-between gap-1">
                      <span className="min-w-0 truncate text-[9px] font-medium leading-tight text-purple-600" title={feriado}>{feriado}</span>
                      <button type="button" disabled={!todas.length} onClick={() => abrirLista(format(dia, "dd/MM/yyyy"), todas)}
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${isToday(dia) ? "bg-primary text-primary-foreground" : temAtraso ? "text-red-700" : "text-muted-foreground"}`}>
                        {format(dia, "d")}
                      </button>
                    </div>
                    {todas.length > 0 && (
                      <div className="h-1 rounded-full bg-muted" title={`${todas.length} rotina(s)`}>
                        <div className={`h-1 rounded-full ${temAtraso ? "bg-red-500" : "bg-primary/60"}`} style={{ width: `${Math.max(12, intensidade * 100)}%` }} />
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1">
                      {[...grupos.entries()].map(([pid, itens]) => {
                        const p = pessoaDe.get(pid);
                        const atr = itens.filter(atrasada).length;
                        const abertas = itens.filter((r) => !fechada(r)).length;
                        return (
                          <button key={pid} type="button" onClick={() => abrirLista(`${p?.nome ?? "—"} · ${format(dia, "dd/MM")}`, itens)}
                            title={`${p?.nome}: ${itens.length} rotina(s)${atr ? `, ${atr} atrasada(s)` : ""}`}
                            className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white hover:opacity-80 ${abertas === 0 ? "opacity-40" : ""} ${atr ? "ring-2 ring-red-500 ring-offset-1 ring-offset-card" : ""}`}
                            style={{ backgroundColor: p?.cor ?? "#6b7280" }}>
                            {iniciais(p?.nome ?? "?")} {itens.length}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-3 border-t pt-3 text-[11px] text-muted-foreground">
              <span>Cada bolinha = um colaborador (iniciais + quantidade). Clique para ver as rotinas.</span>
              <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full ring-2 ring-red-500" /> tem atrasada</span>
              <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-slate-400 opacity-40" /> todas concluídas</span>
              <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded border border-purple-300 bg-purple-100" /> feriado</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4" />Por colaborador no mês</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {resumo.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma rotina neste mês.</p>}
            {resumo.map(({ pessoa, total, abertas, atrasadas, concluidas }) => (
              <button key={pessoa.id} type="button" className="w-full rounded-md border p-2.5 text-left transition hover:border-primary"
                onClick={() => setFilterPessoa(filterPessoa === pessoa.id ? "_todos" : pessoa.id)}>
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ backgroundColor: pessoa.cor }}>{iniciais(pessoa.nome)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{pessoa.nome}</span>
                  {atrasadas > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">{atrasadas} atrasada(s)</span>}
                </div>
                <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted">
                  <div className="bg-emerald-500" style={{ width: `${(concluidas / total) * 100}%` }} />
                  <div className="bg-red-500" style={{ width: `${(atrasadas / total) * 100}%` }} />
                  <div className="bg-amber-400" style={{ width: `${((abertas - atrasadas) / total) * 100}%` }} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{total} no mês · {concluidas} concluída(s) · {abertas} em aberto</p>
              </button>
            ))}
            {filterPessoa !== "_todos" && <Button variant="ghost" size="sm" className="w-full" onClick={() => setFilterPessoa("_todos")}>Ver toda a equipe</Button>}
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!lista} onOpenChange={(o) => !o && setLista(null)}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>{lista?.titulo} · {lista?.itens.length} rotina(s)</DialogTitle></DialogHeader>
          <div className="space-y-1.5">
            {lista?.itens.map((r) => (
              <button key={r.id} type="button" onClick={() => { setSelectedRotinaId(r.id); setLista(null); }}
                className="flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm hover:border-primary">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{r.titulo}{r.competencia ? ` (${r.competencia})` : ""}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {r.empresas?.razao_social ?? "—"} · {r.responsavel?.nome ?? "Sem responsável"} · prazo {prazoEfetivo(r).split("-").reverse().join("/")}
                    {atrasada(r) && <b className="text-red-600"> · atrasada</b>}
                  </span>
                </span>
                <StatusBadge status={r.status} />
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {selectedRotina && (
        <RotinaDetalhe rotina={selectedRotina} onClose={() => setSelectedRotinaId(null)} onUpdated={() => { /* react-query atualiza */ }} />
      )}
    </div>
  );
}

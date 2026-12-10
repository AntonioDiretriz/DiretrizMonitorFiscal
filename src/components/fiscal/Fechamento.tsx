import { AlertTriangle, CheckCircle2, Lock, LockOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MESES } from "@/lib/fiscal/lucro-presumido";
import { mesIniciado, mesVencido, mesesPendentes } from "@/lib/fiscal/fechamento";

/** Doze quadradinhos: verde = encerrado, vermelho = falta encerrar, cinza = ainda não venceu. */
export function MesesSituacao({ ano, fechados }: { ano: number; fechados: Set<number> }) {
  return (
    <span className="flex gap-1">
      {MESES.map((m, i) => {
        const ok = fechados.has(i), falta = !ok && mesVencido(ano, i);
        return (
          <span key={m} title={`${m}: ${ok ? "encerrado" : falta ? "falta encerrar" : "em andamento ou futuro"}`}
            className={"flex h-6 min-w-0 flex-1 items-center justify-center rounded text-[10px] font-semibold " +
              (ok ? "bg-emerald-600 text-white" : falta ? "bg-red-600 text-white" : "bg-muted text-muted-foreground")}>
            {m}
          </span>
        );
      })}
    </span>
  );
}

/** Aviso no topo da apuração com o que falta encerrar. */
export function AvisoPendencias({ ano, fechados, onEncerrarTodos }: { ano: number; fechados: Set<number>; onEncerrarTodos: (meses: number[]) => void }) {
  const p = mesesPendentes(ano, fechados);
  if (!p.length) {
    return fechados.size === 0 ? null : (
      <p className="flex items-center gap-2 rounded-lg border border-emerald-600/40 bg-emerald-600/10 px-4 py-3 text-sm font-medium"><CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />Todos os meses vencidos de {ano} estão encerrados.</p>
    );
  }
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-red-600 px-4 py-3 text-white">
      <p className="flex items-center gap-2 text-sm"><AlertTriangle className="h-5 w-5 shrink-0" />
        <span><b>{p.length === 1 ? "Falta encerrar 1 mês" : `Faltam encerrar ${p.length} meses`}:</b> {p.map((m) => MESES[m]).join(", ")}</span></p>
      {p.length > 1 && <Button size="sm" variant="secondary" onClick={() => {
        if (window.confirm(`Encerrar de uma vez ${p.map((m) => MESES[m]).join(", ")} de ${ano}?`)) onEncerrarTodos(p);
      }}>Encerrar todos</Button>}
    </div>
  );
}

/** Linha da grade de lançamentos com o botão de encerrar ou reabrir cada mês. */
export function LinhaFechamento({ ano, fechados, onEncerrar, onReabrir }: { ano: number; fechados: Set<number>; onEncerrar: (mes: number) => void; onReabrir: (mes: number) => void }) {
  return (
    <tr>
      <td className="sticky left-0 z-10 bg-card px-3 py-1.5 font-medium">Situação do mês</td>
      {MESES.map((m, i) => {
        const ok = fechados.has(i), falta = !ok && mesVencido(ano, i);
        return (
          <td key={m} className="px-1 py-1 text-right">
            <Button size="sm" variant={ok || falta ? "default" : "outline"} disabled={!ok && !mesIniciado(ano, i)}
              aria-label={ok ? `Reabrir ${m}` : `Encerrar ${m}`} title={ok ? "Encerrado. Clique para reabrir" : falta ? "Falta encerrar" : undefined}
              className={"h-7 w-full px-1 text-xs " + (ok ? "bg-emerald-600 text-white hover:bg-emerald-700" : falta ? "bg-red-600 text-white hover:bg-red-700" : "")}
              onClick={() => (ok ? onReabrir(i) : onEncerrar(i))}>
              {ok ? <><Lock className="mr-1 h-3 w-3" />Encerrado</> : <><LockOpen className="mr-1 h-3 w-3" />Encerrar</>}
            </Button>
          </td>
        );
      })}
    </tr>
  );
}

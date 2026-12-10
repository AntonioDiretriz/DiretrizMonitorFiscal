import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { carregarFechamentos, type Fechamento } from "./dados";
import { MESES } from "./lucro-presumido";

/** Mês que já terminou e, portanto, precisa estar apurado e encerrado. `mes` de 0 a 11. */
export const mesVencido = (ano: number, mes: number, hoje = new Date()) => new Date(ano, mes + 1, 1) <= hoje;
export const mesIniciado = (ano: number, mes: number, hoje = new Date()) => new Date(ano, mes, 1) <= hoje;
export const mesesPendentes = (ano: number, fechados: Set<number>, hoje = new Date()) =>
  Array.from({ length: 12 }, (_, m) => m).filter((m) => mesVencido(ano, m, hoje) && !fechados.has(m));

/** Meses encerrados da empresa no ano, com as ações de encerrar e reabrir. */
export function useFechamentos(regime: "lp" | "lr", empresaId: string, ano: number) {
  const qc = useQueryClient();
  const { ownerUserId, displayName } = useAuth();
  const q = useQuery({ queryKey: ["fiscal-fechamentos", regime, ano, empresaId], queryFn: () => carregarFechamentos(regime, ano, empresaId) });
  const porMes = new Map<number, Fechamento>((q.data ?? []).map((f) => [f.mes - 1, f]));
  const atualizar = () => qc.invalidateQueries({ queryKey: ["fiscal-fechamentos", regime, ano] });

  const encerrar = async (meses: number[], valores: (mes: number) => Record<string, number>) => {
    const { error } = await db.from("fiscal_fechamentos").upsert(
      meses.map((m) => ({ escritorio_id: ownerUserId, empresa_id: empresaId, regime, ano, mes: m + 1, valores: valores(m), encerrado_por_nome: displayName || null, encerrado_em: new Date().toISOString() })),
      { onConflict: "empresa_id,regime,ano,mes" });
    if (error) { toast.error("Não foi possível encerrar", { description: error.message }); return; }
    await atualizar();
    toast.success(meses.length === 1 ? `${MESES[meses[0]]}/${ano} encerrado` : `${meses.length} meses encerrados`);
  };
  const reabrir = async (mes: number) => {
    if (!window.confirm(`Reabrir ${MESES[mes]}/${ano}? Os lançamentos do mês voltam a poder ser alterados.`)) return;
    const { error } = await db.from("fiscal_fechamentos").delete().eq("empresa_id", empresaId).eq("regime", regime).eq("ano", ano).eq("mes", mes + 1);
    if (error) { toast.error("Não foi possível reabrir", { description: error.message }); return; }
    await atualizar();
  };
  return { porMes, fechados: new Set(porMes.keys()), carregando: q.isLoading, erro: q.error, encerrar, reabrir };
}

/** Impostos que mudaram depois do encerramento (por edição de regra, por exemplo). */
export function mudouDepois(f: Fechamento | undefined, atual: Record<string, number>): string[] {
  if (!f?.valores) return [];
  return Object.keys(atual).filter((k) => Math.abs((f.valores![k] ?? 0) - atual[k]) > 0.01);
}

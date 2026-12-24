import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, RotateCcw, Scale } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { formatBRL } from "@/lib/fronteira/format";
import type { RegimeNcm } from "@/lib/fronteira/insights-ncm";
import {
  contestacaoDa, declaradoDa, MOTIVOS_SEFAZ, montarContestacao,
  type Contestacao, type NotaContestacao,
} from "@/lib/fronteira/contestacao";
import { cn } from "@/lib/utils";

export type NotaRevisao = NotaContestacao & { chave: string };

/**
 * Revisão da contestação: para cada nota em que a SEFAZ cobrou mais que o calculado,
 * a plataforma sugere motivo e textos; a equipe confirma ou troca antes de salvar.
 * As escolhas (só o que foi mudado) ficam em `escolhas`, por chave nNF|cnpj.
 */
export function RevisaoContestacao({
  notas, regimes, dataRef, escolhas, onChange, travada = false,
}: {
  notas: NotaRevisao[];
  regimes: RegimeNcm[];
  dataRef: string;
  escolhas: Record<string, Partial<Contestacao>>;
  onChange: (chave: string, mudanca: Partial<Contestacao> | null) => void;
  /** Depois de salvo no histórico, a revisão fica só para leitura. */
  travada?: boolean;
}) {
  const [aberta, setAberta] = useState<string | null>(null);
  const comEscolhas = useMemo(() => notas.map((n) => ({ ...n, contestacao: escolhas[n.chave] ?? null })), [notas, escolhas]);
  const candidatas = useMemo(
    () => comEscolhas.filter((n) => n.icmsSefaz - declaradoDa(n) >= 0.01).sort((a, b) => (b.icmsSefaz - declaradoDa(b)) - (a.icmsSefaz - declaradoDa(a))),
    [comEscolhas],
  );
  const r = useMemo(() => montarContestacao(comEscolhas, regimes, dataRef), [comEscolhas, regimes, dataRef]);

  if (candidatas.length === 0) return null;

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Scale className="h-4 w-4 text-primary" /> Contestação na SEFAZ
          <span className="font-normal text-muted-foreground">
            ({r.notas.length} de {candidatas.length} {candidatas.length === 1 ? "nota cobrada a mais" : "notas cobradas a mais"})
          </span>
        </div>
        <div className="flex gap-4 text-sm">
          <span>Contestar <b className="tabular-nums text-destructive">{formatBRL(r.totalContestar)}</b></span>
          <span>Pagar <b className="tabular-nums">{formatBRL(r.totalPagar)}</b></span>
        </div>
      </div>
      <p className="border-t px-5 py-2 text-xs text-muted-foreground">
        {travada
          ? "Salvo no histórico. O relatório de contestação sai pelo Histórico, nos botões de PDF."
          : "Motivo e textos sugeridos a partir dos XMLs. Confira, ajuste se precisar e salve no histórico: o relatório de contestação sai pelo Histórico."}
      </p>
      <datalist id="motivos-sefaz">
        {MOTIVOS_SEFAZ.map((m) => <option key={m} value={m} />)}
      </datalist>
      <div className="divide-y border-t">
        {candidatas.map((n) => {
          const c = contestacaoDa(n, regimes, dataRef);
          const excesso = n.icmsSefaz - declaradoDa(n);
          const editada = !!escolhas[n.chave];
          const expandida = aberta === n.chave;
          return (
            <div key={n.chave} className={cn("px-5 py-2.5", !c.contestar && "opacity-60")}>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Checkbox
                  checked={c.contestar}
                  disabled={travada}
                  onCheckedChange={(v) => onChange(n.chave, { ...escolhas[n.chave], contestar: v === true })}
                  aria-label={`Contestar a NF ${n.nNF}`}
                />
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left" onClick={() => setAberta(expandida ? null : n.chave)}>
                  {expandida ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                  <span className="font-medium">NF {n.nNF}</span>
                  <span className="truncate text-muted-foreground">{n.nomeEmitente}</span>
                </button>
                <span className="text-xs text-muted-foreground">{c.motivo}</span>
                <span className="w-28 text-right tabular-nums text-destructive">+{formatBRL(excesso)}</span>
              </div>
              {expandida && (
                <div className="mt-3 grid gap-3 pl-7 md:grid-cols-2">
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">Motivo na SEFAZ</span>
                    <Input disabled={travada} list="motivos-sefaz" value={escolhas[n.chave]?.motivo ?? c.motivo} onChange={(e) => onChange(n.chave, { ...escolhas[n.chave], motivo: e.target.value })} />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">Por que contestar</span>
                    <Input disabled={travada} value={escolhas[n.chave]?.resumo ?? c.resumo} onChange={(e) => onChange(n.chave, { ...escolhas[n.chave], resumo: e.target.value })} />
                  </label>
                  <label className="space-y-1 text-xs md:col-span-2">
                    <span className="text-muted-foreground">
                      Texto para o campo Descrição · cobrado {formatBRL(n.icmsSefaz)}, declarado {formatBRL(declaradoDa(n))}
                    </span>
                    <Textarea disabled={travada} rows={3} value={escolhas[n.chave]?.texto ?? c.texto} onChange={(e) => onChange(n.chave, { ...escolhas[n.chave], texto: e.target.value })} />
                  </label>
                  {editada && !travada && (
                    <div className="md:col-span-2">
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onChange(n.chave, null)}>
                        <RotateCcw className="mr-1 h-3 w-3" /> Voltar para a sugestão
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

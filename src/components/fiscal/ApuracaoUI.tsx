import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { num } from "@/lib/fiscal/lucro-presumido";

/** Célula numérica da grade. Vazio devolve null; texto inválido é descartado. */
export function CelulaNumero({ valor, onChange, rotulo, travada }: { valor: number | null; onChange: (v: number | null) => void; rotulo?: string; travada?: boolean }) {
  const formatado = valor ? num(valor) : "";
  const [txt, setTxt] = useState(formatado);
  const [foco, setFoco] = useState(false);
  useEffect(() => { if (!foco) setTxt(formatado); }, [formatado, foco]);
  const confirmar = () => {
    setFoco(false);
    if (txt === formatado) return;
    if (!txt.trim()) { onChange(null); return; }
    const n = Number(txt.trim().replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(n)) onChange(n); else setTxt(formatado);
  };
  return (
    <input
      className="h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-right tabular-nums outline-none hover:border-input focus:border-primary focus:bg-background disabled:cursor-not-allowed disabled:border-transparent disabled:bg-emerald-600/10"
      disabled={travada} title={travada ? "Mês encerrado. Reabra para alterar." : undefined}
      value={txt} aria-label={rotulo} inputMode="text"
      onFocus={() => setFoco(true)} onBlur={confirmar}
      onChange={(e) => setTxt(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
    />
  );
}

export function Kpi({ titulo, valor, destaque, detalhe }: { titulo: string; valor: string; destaque?: boolean; detalhe?: string }) {
  return (
    <Card className={destaque ? "border-0 bg-[#ED3237] text-white" : ""}>
      <CardContent className="p-5">
        <p className={destaque ? "text-sm opacity-90" : "text-sm text-muted-foreground"}>{titulo}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{valor}</p>
        {detalhe && <p className={destaque ? "mt-0.5 text-xs opacity-80" : "mt-0.5 text-xs text-muted-foreground"}>{detalhe}</p>}
      </CardContent>
    </Card>
  );
}

export function Painel({ titulo, children, className = "" }: { titulo: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader className="pb-2"><CardTitle className="text-base">{titulo}</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

import type { ReactNode } from "react";
import { useTheme } from "next-themes";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
export const moeda = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const numero = (n: number, casas = 2) => n.toLocaleString("pt-BR", { maximumFractionDigits: casas });
export const pct = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${numero(v * 100, 1)}%`);
export const csv = (n: number) => n.toFixed(2).replace(".", ",");
const eixo = (v: number) => v.toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

/** Azul e vermelho da marca em tons que também se distinguem para quem tem daltonismo, nos dois temas. */
export function useCores() {
  const escuro = useTheme().resolvedTheme === "dark";
  return {
    azul: escuro ? "#6C8AE4" : "#2A4B9B", vermelho: "#ED3237", neutro: escuro ? "#7C8399" : "#A3A9B8",
    grade: escuro ? "#2A2F4A" : "#E5E7EB", texto: escuro ? "#C3C8D8" : "#5B6275",
  };
}

/** Colunas por mês comparando duas séries. */
export function BarrasMensais({ dados, series }: { dados: { mes: number; a: number; b: number }[]; series: [{ nome: string; cor: string }, { nome: string; cor: string }] }) {
  const cor = useCores();
  return (
    <ResponsiveContainer width="100%" height={270}>
      <BarChart data={dados.map((d) => ({ ...d, mes: MESES[d.mes - 1] }))} barGap={2}>
        <CartesianGrid vertical={false} stroke={cor.grade} />
        <XAxis dataKey="mes" tickLine={false} axisLine={{ stroke: cor.grade }} tick={{ fill: cor.texto, fontSize: 12 }} />
        <YAxis tickFormatter={eixo} tickLine={false} axisLine={false} tick={{ fill: cor.texto, fontSize: 12 }} width={60} />
        <Tooltip
          formatter={(v: number) => moeda(v)}
          contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 600 }} itemStyle={{ color: "hsl(var(--foreground))" }}
          cursor={{ fill: "hsl(var(--muted))", opacity: 0.5 }}
        />
        <Legend formatter={(v: string) => <span className="text-xs text-muted-foreground">{v}</span>} />
        <Bar dataKey="a" name={series[0].nome} fill={series[0].cor} isAnimationActive={false} maxBarSize={18} radius={[4, 4, 0, 0]} />
        <Bar dataKey="b" name={series[1].nome} fill={series[1].cor} isAnimationActive={false} maxBarSize={18} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Linha de lista com barra proporcional. */
export function LinhaBarra({ nome, valor, parte, cor, children }: { nome: ReactNode; valor: string; parte: number; cor: string; children?: ReactNode }) {
  return (
    <li>
      <div className="flex justify-between gap-2"><span className="min-w-0 truncate">{nome}</span><span className="shrink-0 tabular-nums">{valor}</span></div>
      <div className="mt-1 h-2 rounded bg-muted"><div className="h-2 rounded-r" style={{ width: `${Math.min(100, Math.max(0, parte * 100))}%`, background: cor }} /></div>
      {children}
    </li>
  );
}

export function Indicador({ titulo, valor, detalhe }: { titulo: string; valor: string; detalhe?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{titulo}</p>
        <p className="mt-1 text-xl font-semibold">{valor}</p>
        {detalhe && <p className="mt-0.5 text-xs text-muted-foreground">{detalhe}</p>}
      </CardContent>
    </Card>
  );
}

export function Quadro({ titulo, sub, acao, children }: { titulo: string; sub?: string; acao?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-2">
        <div><CardTitle className="text-base">{titulo}</CardTitle>{sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}</div>
        {acao}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export const Carregando = () => <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
export const Vazio = ({ children }: { children: ReactNode }) => (
  <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">{children}</CardContent></Card>
);
export const Erro = ({ erro }: { erro: unknown }) => (
  <Card>
    <CardContent className="flex items-center gap-2 py-6 text-sm text-destructive">
      <AlertTriangle className="h-4 w-4" />Não foi possível carregar: {(erro as { message?: string })?.message ?? "erro desconhecido"}
    </CardContent>
  </Card>
);

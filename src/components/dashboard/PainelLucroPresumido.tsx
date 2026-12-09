import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { db } from "@/lib/dp/db";
import { CAMPOS_ENTRADA, MESES, brl, calcularAno, guiasDoAno, mesVazio, type MesEntrada } from "@/lib/fiscal/lucro-presumido";

const CORES = ["#10143D", "#ED3237", "#3B82F6", "#F59E0B", "#10B981"];
const TRIBUTOS = ["IRPJ", "CSLL", "PIS", "COFINS", "ISS"] as const;
type Empresa = { id: string; razao_social: string; aliquota_iss: number | null };
type LinhaApuracao = { empresa_id: string; mes: number } & Record<string, unknown>;

/** O Supabase devolve no máximo 1000 linhas por consulta: busca em páginas. */
async function paginar<T>(consulta: (de: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await consulta(de);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

const pct = (v: number) => (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%";
const kfmt = (v: number) => (v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + "k";

/** Dashboard consolidado da Apuração Lucro Presumido de todos os clientes no ano. */
export function PainelLucroPresumido() {
  const navigate = useNavigate();
  const anoAtual = new Date().getFullYear();
  const [ano, setAno] = useState(anoAtual);

  const dados = useQuery({
    queryKey: ["dashboard-lp", ano],
    queryFn: async () => {
      const [empresas, linhas] = await Promise.all([
        paginar<Empresa>((de) => db.from("empresas").select("id, razao_social, aliquota_iss").order("id").range(de, de + 999)),
        paginar<LinhaApuracao>((de) => db.from("fiscal_apuracao_lp").select("*").eq("ano", ano).order("id").range(de, de + 999)),
      ]);
      return { empresas, linhas };
    },
  });

  const consolidado = useMemo(() => {
    if (!dados.data) return null;
    const porEmpresa = new Map<string, MesEntrada[]>();
    for (const row of dados.data.linhas) {
      const ms = porEmpresa.get(row.empresa_id) ?? Array.from({ length: 12 }, mesVazio);
      for (const c of CAMPOS_ENTRADA) ms[row.mes - 1][c.key] = Number(row[c.key]) || 0;
      porEmpresa.set(row.empresa_id, ms);
    }
    const nomes = new Map(dados.data.empresas.map((e) => [e.id, e]));
    const empresas = [...porEmpresa.entries()].map(([id, ms]) => {
      const e = nomes.get(id);
      const r = calcularAno(ms, Number(e?.aliquota_iss ?? 0.03));
      return { id, nome: e?.razao_social ?? "—", r, guias: guiasDoAno(r, ano) };
    }).filter((x) => x.r.totais.receita > 0 || x.r.totais.impostos > 0);

    const mensal = MESES.map((mes, m) => {
      const linha: Record<string, number | string> = { mes };
      for (const t of TRIBUTOS) linha[t] = empresas.reduce((s, e) => s + e.guias.filter((g) => g.mes === m && g.tributo === t).reduce((a, g) => a + g.valor, 0), 0);
      return linha;
    });
    const composicao = TRIBUTOS.map((t) => ({ name: t, value: empresas.reduce((s, e) => s + e.guias.filter((g) => g.tributo === t).reduce((a, g) => a + g.valor, 0), 0) }));
    const receitaTri = [0, 1, 2, 3].map((i) => ({
      tri: `${i + 1}º Tri`,
      Mercadorias: empresas.reduce((s, e) => s + e.r.trimestral[i].receitaMercadorias, 0),
      Serviços: empresas.reduce((s, e) => s + e.r.trimestral[i].receitaServicos, 0),
    }));
    const receita = empresas.reduce((s, e) => s + e.r.totais.receita, 0);
    const impostos = composicao.reduce((s, c) => s + c.value, 0);
    const hoje = new Date().toISOString().slice(0, 10);
    const mesHoje = hoje.slice(0, 7);
    const vencemNoMes = empresas.flatMap((e) => e.guias).filter((g) => g.vencimento?.startsWith(mesHoje) && g.vencimento >= hoje);
    return {
      empresas: empresas.sort((a, b) => b.r.totais.impostos - a.r.totais.impostos),
      mensal, composicao, receitaTri, receita, impostos,
      carga: receita ? impostos / receita : 0,
      cargaMedia: empresas.length ? empresas.reduce((s, e) => s + e.r.totais.carga, 0) / empresas.length : 0,
      vencerMes: vencemNoMes.reduce((s, g) => s + g.valor, 0),
    };
  }, [dados.data, ano]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Apuração Lucro Presumido · consolidado</h2>
          <p className="text-sm text-muted-foreground">Todos os clientes com lançamentos no ano, pelo mesmo cálculo da apuração.</p>
        </div>
        <Select value={String(ano)} onValueChange={(v) => setAno(Number(v))}>
          <SelectTrigger className="w-28" aria-label="Ano"><SelectValue /></SelectTrigger>
          <SelectContent>{Array.from({ length: 6 }, (_, i) => anoAtual - 3 + i).map((a) => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      {dados.isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : dados.error || !consolidado ? (
        <p className="text-sm text-destructive">Não foi possível carregar a apuração.</p>
      ) : consolidado.empresas.length === 0 ? (
        <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">Nenhum cliente com lançamentos em {ano}.</CardContent></Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Kpi titulo="Clientes apurados" valor={String(consolidado.empresas.length)} />
            <Kpi titulo="Receita total" valor={brl(consolidado.receita)} />
            <Kpi titulo="Impostos a recolher" valor={brl(consolidado.impostos)} destaque />
            <Kpi titulo="Carga média" valor={pct(consolidado.cargaMedia)} detalhe={`Geral (receita × impostos): ${pct(consolidado.carga)}`} />
            <Kpi titulo="Vence ainda este mês" valor={brl(consolidado.vencerMes)} detalhe="PIS, COFINS, IRPJ e CSLL" />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Painel titulo="Impostos por mês de competência" className="lg:col-span-2">
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={consolidado.mensal}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="mes" fontSize={12} />
                  <YAxis fontSize={11} tickFormatter={kfmt} />
                  <Tooltip formatter={(v: number) => brl(v)} />
                  <Legend />
                  {TRIBUTOS.map((k, i) => <Bar key={k} dataKey={k} stackId="a" fill={CORES[i]} />)}
                </BarChart>
              </ResponsiveContainer>
            </Painel>
            <Painel titulo="Composição dos impostos">
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie data={consolidado.composicao} dataKey="value" nameKey="name" innerRadius={60} outerRadius={100} paddingAngle={2}>
                    {consolidado.composicao.map((_, i) => <Cell key={i} fill={CORES[i]} />)}
                  </Pie>
                  <Tooltip formatter={(v: number) => brl(v)} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </Painel>
            <Painel titulo="Receita por trimestre" className="lg:col-span-3">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={consolidado.receitaTri}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="tri" fontSize={12} />
                  <YAxis fontSize={11} tickFormatter={kfmt} />
                  <Tooltip formatter={(v: number) => brl(v)} />
                  <Legend />
                  <Bar dataKey="Mercadorias" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Serviços" fill="#10143D" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Painel>
          </div>

          <Card className="overflow-hidden">
            <CardHeader className="pb-2"><CardTitle className="text-base">Clientes · do maior imposto para o menor</CardTitle></CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Cliente</th>
                    <th className="px-3 py-2 text-right font-medium">Receita</th>
                    {TRIBUTOS.map((t) => <th key={t} className="px-3 py-2 text-right font-medium">{t}</th>)}
                    <th className="px-3 py-2 text-right font-medium">Total impostos</th>
                    <th className="px-3 py-2 text-right font-medium">Carga</th>
                  </tr>
                </thead>
                <tbody>
                  {consolidado.empresas.map((e) => {
                    const porT = (t: string) => e.guias.filter((g) => g.tributo === t).reduce((s, g) => s + g.valor, 0);
                    return (
                      <tr key={e.id} className="cursor-pointer border-t hover:bg-muted/50" onClick={() => navigate(`/fiscal/apuracao-lp/${e.id}/${ano}`)}>
                        <td className="max-w-72 truncate px-3 py-1.5 font-medium">{e.nome}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{brl(e.r.totais.receita)}</td>
                        {TRIBUTOS.map((t) => <td key={t} className="px-3 py-1.5 text-right tabular-nums">{brl(porT(t))}</td>)}
                        <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{brl(TRIBUTOS.reduce((s, t) => s + porT(t), 0))}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{pct(e.r.totais.carga)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="text-xs text-muted-foreground">Valores a recolher (descontadas retenções, PERSE e deduções; saldos negativos não geram guia). Clique num cliente para abrir a apuração.</p>
        </>
      )}
    </div>
  );
}

function Kpi({ titulo, valor, destaque, detalhe }: { titulo: string; valor: string; destaque?: boolean; detalhe?: string }) {
  return (
    <Card className={destaque ? "border-0 bg-[#ED3237] text-white" : ""}>
      <CardContent className="p-4">
        <p className={destaque ? "text-sm opacity-90" : "text-sm text-muted-foreground"}>{titulo}</p>
        <p className="mt-1 text-xl font-semibold tabular-nums">{valor}</p>
        {detalhe && <p className={destaque ? "mt-0.5 text-xs opacity-80" : "mt-0.5 text-xs text-muted-foreground"}>{detalhe}</p>}
      </CardContent>
    </Card>
  );
}

function Painel({ titulo, children, className = "" }: { titulo: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader className="pb-2"><CardTitle className="text-base">{titulo}</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

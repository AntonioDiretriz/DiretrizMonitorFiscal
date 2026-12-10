import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, FileDown, FileUp, Loader2, Save } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CelulaNumero, Kpi, Painel } from "@/components/fiscal/ApuracaoUI";
import { AvisoPendencias, LinhaFechamento } from "@/components/fiscal/Fechamento";
import { mudouDepois, useFechamentos } from "@/lib/fiscal/fechamento";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { MESES, brl, num } from "@/lib/fiscal/lucro-presumido";
import {
  CAMPOS_LR, LINHAS_LR, calcularLucroReal, guiasLR, importarPlanilhaLR, mesVazioLR, posicaoLR,
  type CampoLR, type GuiaLR, type MesLR, type ResultadoLR, type SaldosLR,
} from "@/lib/fiscal/lucro-real";

export type LinhaLR = { empresa_id: string; mes: number; lucro: number | null } & Record<string, unknown>;

/** Linhas do banco → 12 meses (mês sem lucro informado fica em branco). */
// eslint-disable-next-line react-refresh/only-export-components
export function montarMesesLR(linhas: LinhaLR[]): MesLR[] {
  const out = Array.from({ length: 12 }, mesVazioLR);
  for (const l of linhas) {
    const m = out[l.mes - 1];
    for (const { key } of CAMPOS_LR) {
      if (key === "lucro") m.lucro = l.lucro === null ? null : Number(l.lucro);
      else m[key] = Number(l[key]) || 0;
    }
  }
  return out;
}

const fmtDia = (d: string) => d.split("-").reverse().join("/");
const kfmt = (v: number) => (v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + "k";

export default function ApuracaoLREmpresa() {
  const { empresaId = "", ano = "" } = useParams();
  // Trocar de empresa ou de ano recomeça a tela (não mistura lançamentos)
  return <Apuracao key={`${empresaId}-${ano}`} empresaId={empresaId} ano={Number(ano)} />;
}

function Apuracao({ empresaId, ano }: { empresaId: string; ano: number }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { ownerUserId, user } = useAuth();

  const dados = useQuery({
    queryKey: ["fiscal-lr", empresaId, ano],
    queryFn: async () => {
      const [emp, linhas, saldo] = await Promise.all([
        db.from("empresas").select("id, razao_social, cnpj, regime_tributario").eq("id", empresaId).single(),
        db.from("fiscal_apuracao_lr").select("*").eq("empresa_id", empresaId).eq("ano", ano),
        db.from("fiscal_apuracao_lr_ano").select("prejuizo_fiscal, base_negativa_csll").eq("empresa_id", empresaId).eq("ano", ano).maybeSingle(),
      ]);
      for (const x of [emp, linhas, saldo]) if (x.error) throw x.error;
      return {
        empresa: emp.data as { id: string; razao_social: string; cnpj: string | null; regime_tributario: string | null },
        meses: montarMesesLR((linhas.data ?? []) as LinhaLR[]),
        saldos: { prejuizo: Number(saldo.data?.prejuizo_fiscal ?? 0), baseNegativa: Number(saldo.data?.base_negativa_csll ?? 0) } as SaldosLR,
      };
    },
  });

  const fech = useFechamentos("lr", empresaId, ano);
  const [meses, setMeses] = useState<MesLR[]>(() => Array.from({ length: 12 }, mesVazioLR));
  const [saldos, setSaldos] = useState<SaldosLR>({ prejuizo: 0, baseNegativa: 0 });
  const [alterado, setAlterado] = useState(false);
  const [status, setStatus] = useState<"salvo" | "salvando" | "erro">("salvo");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!dados.data) return;
    setMeses(dados.data.meses); setSaldos(dados.data.saldos);
    setAlterado(false); setStatus("salvo");
  }, [dados.data]);

  const r = useMemo(() => calcularLucroReal(meses, saldos), [meses, saldos]);

  const salvar = async () => {
    if (!dados.data || !ownerUserId) return false;
    setStatus("salvando"); setAlterado(false);
    const base = { escritorio_id: ownerUserId, empresa_id: empresaId, ano, updated_at: new Date().toISOString() };
    const [a, b] = await Promise.all([
      db.from("fiscal_apuracao_lr").upsert(meses.map((m, i) => ({ ...base, ...m, mes: i + 1, updated_by: user?.id })), { onConflict: "empresa_id,ano,mes" }),
      db.from("fiscal_apuracao_lr_ano").upsert({ ...base, prejuizo_fiscal: saldos.prejuizo, base_negativa_csll: saldos.baseNegativa }, { onConflict: "empresa_id,ano" }),
    ]);
    const erro = a.error ?? b.error;
    if (erro) { setAlterado(true); setStatus("erro"); toast.error("Erro ao salvar", { description: erro.message }); return false; }
    qc.invalidateQueries({ queryKey: ["fiscal-lr-ano", ano] });
    setStatus("salvo");
    return true;
  };
  const salvarRef = useRef(salvar);
  salvarRef.current = salvar;
  // Salvamento automático 1,5 s depois da última edição
  useEffect(() => {
    if (!alterado) return;
    const t = setTimeout(() => salvarRef.current(), 1500);
    return () => clearTimeout(t);
  }, [alterado, meses, saldos]);

  if (dados.isLoading || fech.carregando) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (dados.error || fech.erro || !dados.data) return <p className="text-sm text-destructive">Não foi possível carregar a apuração. Verifique se a migração do Lucro Real foi aplicada.</p>;
  const { empresa } = dados.data;

  const editar = (i: number, k: CampoLR, v: number | null) => {
    setMeses((ms) => ms.map((m, j) => (j === i ? { ...m, [k]: k === "lucro" ? v : v ?? 0 } : m)));
    setAlterado(true);
  };
  const editarSaldo = (k: keyof SaldosLR, v: number | null) => { setSaldos((s) => ({ ...s, [k]: Math.abs(v ?? 0) })); setAlterado(true); };

  const importar = async (f: File) => {
    try {
      const p = await importarPlanilhaLR(await f.arrayBuffer());
      if (p.ano && p.ano !== ano) { toast.error(`A planilha é de ${p.ano}. Abra a apuração de ${p.ano} para importar.`); return; }
      const temDados = meses.some((m) => m.lucro !== null);
      if (!window.confirm(`Importar a planilha de "${p.empresa || "empresa não identificada"}" para ${empresa.razao_social}, ${ano}?${temDados ? " Os lançamentos atuais serão substituídos." : ""}`)) return;
      setMeses((ms) => p.meses.map((n, i) => (fech.fechados.has(i) ? ms[i] : n))); setSaldos(p.saldos); setAlterado(true);
      toast.success("Planilha importada. Salvando…");
    } catch (e) {
      toast.error("Não foi possível ler a planilha", { description: e instanceof Error ? e.message : undefined });
    }
  };

  const exportarPdf = async () => {
    if ((alterado || status === "erro") && !(await salvar())) return;
    try {
      const { gerarRelatorioLR } = await import("@/lib/fiscal/lucro-real-pdf");
      gerarRelatorioLR({ empresa, ano, meses, saldos }).save(`Apuracao_LR_${empresa.razao_social.replace(/[^\w]+/g, "_")}_${ano}.pdf`);
      toast.success("Relatório gerado. Confira a pasta de downloads.");
    } catch (e) {
      toast.error("Não foi possível gerar o PDF. Recarregue a página e tente de novo.", { description: e instanceof Error ? e.message : undefined });
    }
  };

  const guias = guiasLR(r, ano);
  const valoresDoMes = (m: number): Record<string, number> => Object.fromEntries(guias.filter((g) => g.mes === m).map((g) => [g.tributo, Math.round(g.valor * 100) / 100]));
  const encerrar = async (ms: number[]) => {
    const semLucro = ms.filter((m) => meses[m].lucro === null);
    if (semLucro.length) { toast.error(`Informe o lucro de ${semLucro.map((m) => MESES[m]).join(", ")} antes de encerrar.`); return; }
    if (alterado && !(await salvar())) return;
    await fech.encerrar(ms, valoresDoMes);
  };
  const divergentes = [...fech.fechados].sort((a, b) => a - b).filter((m) => mudouDepois(fech.porMes.get(m), valoresDoMes(m)).length);
  const pos = posicaoLR(r);
  const ult = r[r.length - 1];
  const mesAtual = r.length ? MESES[r.length - 1] : "—";
  const doMes = guias.filter((g) => g.mes === r.length - 1).reduce((s, g) => s + g.valor, 0);
  const grafico = r.map((x, i) => ({ mes: MESES[i], "Lucro do mês": x.lucroMes, "Lucro acumulado": x.lucroAcumulado, IRPJ: Math.max(0, x.irPagar), CSLL: Math.max(0, x.csllPagar) }));
  const atual = new Date().getFullYear();

  return (
    <div className="space-y-6">
      <Link to="/fiscal/apuracao-lr" className="inline-flex items-center text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="mr-1 h-4 w-4" />Apuração Lucro Real</Link>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{empresa.razao_social}</h1>
          <p className="text-sm text-muted-foreground">Lucro Real por estimativa · CNPJ {empresa.cnpj || "—"}</p>
          {empresa.regime_tributario !== "real" && <p className="mt-1 text-sm text-destructive">No cadastro, esta empresa não está no Lucro Real.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={String(ano)} onValueChange={async (v) => { if (alterado && !(await salvar())) return; navigate(`/fiscal/apuracao-lr/${empresaId}/${v}`); }}>
            <SelectTrigger className="w-24" aria-label="Ano"><SelectValue /></SelectTrigger>
            <SelectContent>{Array.from({ length: 6 }, (_, i) => atual - 3 + i).map((a) => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}</SelectContent>
          </Select>
          <input ref={fileRef} type="file" accept=".xlsx,.xls" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importar(f); e.target.value = ""; }} />
          <Button variant="outline" onClick={() => fileRef.current?.click()}><FileUp className="mr-2 h-4 w-4" />Importar Excel</Button>
          <Button onClick={exportarPdf} disabled={status === "salvando" || !r.length}><FileDown className="mr-2 h-4 w-4" />Relatório PDF</Button>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            {status === "erro" ? <span className="text-destructive">Erro ao salvar</span>
              : alterado || status === "salvando" ? <><Save className="h-3.5 w-3.5" />Salvando…</>
              : <><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />Tudo salvo</>}
          </span>
        </div>
      </div>

      <AvisoPendencias ano={ano} fechados={fech.fechados} onEncerrarTodos={encerrar} />
      {divergentes.length > 0 && <p className="rounded-lg border border-amber-500 bg-amber-500/10 px-4 py-3 text-sm"><b>O imposto mudou depois do encerramento</b> em {divergentes.map((m) => MESES[m]).join(", ")}. Confira e, se estiver certo, reabra e encerre de novo.</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi titulo="Lucro acumulado" valor={brl(ult?.lucroAcumulado ?? 0)} detalhe={r.length ? `Jan a ${mesAtual}` : "Informe o lucro de janeiro"} />
        <Kpi titulo={`A recolher de ${mesAtual}`} valor={brl(doMes)} destaque detalhe={r.length && doMes === 0 ? "Pagamento suspenso pelo balancete" : "IRPJ + CSLL"} />
        <Kpi titulo="IRPJ devido no ano" valor={brl(pos.irpj.devido)} detalhe={textoSaldo(pos.irpj.saldo)} />
        <Kpi titulo="CSLL devida no ano" valor={brl(pos.csll.devido)} detalhe={textoSaldo(pos.csll.saldo)} />
      </div>

      <Tabs defaultValue="lancamentos">
        <TabsList>
          <TabsTrigger value="lancamentos">Lançamentos</TabsTrigger>
          <TabsTrigger value="recolher">A recolher</TabsTrigger>
          <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
          <TabsTrigger value="tabela">Demonstrativos</TabsTrigger>
        </TabsList>

        <TabsContent value="lancamentos" className="mt-4 space-y-4">
          <Card>
            <CardContent className="flex flex-wrap gap-6 p-4">
              {([["prejuizo", "Prejuízo fiscal de anos anteriores"], ["baseNegativa", "Base negativa de CSLL de anos anteriores"]] as const).map(([k, l]) => (
                <div key={k} className="w-72 space-y-1">
                  <p className="text-sm text-muted-foreground">{l}</p>
                  <div className="rounded-md border"><CelulaNumero rotulo={l} valor={saldos[k]} onChange={(v) => editarSaldo(k, v)} /></div>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <CabecalhoMeses titulo="Lançamento" />
                <tbody>
                  <LinhaFechamento ano={ano} fechados={fech.fechados} onEncerrar={(m) => encerrar([m])} onReabrir={fech.reabrir} />
                  {CAMPOS_LR.map((c) => (
                    <Fragment key={c.key}>
                      {"grupo" in c && <LinhaGrupo titulo={c.grupo} colunas={13} />}
                      <tr className="border-t">
                        <td className="sticky left-0 z-10 bg-card px-3 py-1.5">{c.label}</td>
                        {meses.map((m, i) => <td key={i} className="px-1 py-1"><CelulaNumero rotulo={`${c.label}, ${MESES[i]}`} valor={m[c.key]} travada={fech.fechados.has(i)} onChange={(v) => editar(i, c.key, v)} /></td>)}
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="text-xs text-muted-foreground">
            Informe os valores de cada mês, não o acumulado; prejuízo entra com sinal negativo. O cálculo vai até o último mês com lucro informado. Nas retenções, informe só o valor utilizado no mês. Os dados são salvos automaticamente.
          </p>
        </TabsContent>

        <TabsContent value="recolher" className="mt-4"><TabelaGuias guias={guias} /></TabsContent>

        <TabsContent value="dashboard" className="mt-4 grid gap-4 lg:grid-cols-2">
          <Painel titulo="Lucro do mês e acumulado">
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={grafico}>
                <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="mes" fontSize={12} /><YAxis fontSize={11} tickFormatter={kfmt} />
                <Tooltip formatter={(v: number) => brl(v)} /><Legend />
                <Line dataKey="Lucro do mês" stroke="#F59E0B" strokeWidth={2} /><Line dataKey="Lucro acumulado" stroke="#3B82F6" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </Painel>
          <Painel titulo="IRPJ e CSLL por mês">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={grafico}>
                <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="mes" fontSize={12} /><YAxis fontSize={11} tickFormatter={kfmt} />
                <Tooltip formatter={(v: number) => brl(v)} /><Legend />
                <Bar dataKey="IRPJ" stackId="a" fill="#3B82F6" /><Bar dataKey="CSLL" stackId="a" fill="#ED3237" />
              </BarChart>
            </ResponsiveContainer>
          </Painel>
        </TabsContent>

        <TabsContent value="tabela" className="mt-4"><Demonstrativo r={r} /></TabsContent>
      </Tabs>
    </div>
  );
}

const textoSaldo = (s: number) => (s < -0.005 ? `${brl(-s)} a mais em estimativas e retenções` : "Coberto pelas estimativas");

function CabecalhoMeses({ titulo, n = 12 }: { titulo: string; n?: number }) {
  return (
    <thead className="bg-[#10143D] text-white">
      <tr>
        <th className="sticky left-0 z-10 min-w-72 bg-[#10143D] px-3 py-2 text-left font-medium">{titulo}</th>
        {MESES.slice(0, n).map((m) => <th key={m} className="min-w-32 px-3 py-2 text-right font-medium">{m}</th>)}
      </tr>
    </thead>
  );
}

function LinhaGrupo({ titulo, colunas }: { titulo: string; colunas: number }) {
  return <tr className="bg-muted"><td colSpan={colunas} className="px-3 py-1.5 text-xs font-semibold text-[#ED3237]">{titulo}</td></tr>;
}

const Vazio = () => <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">Informe o lucro líquido de pelo menos um mês em Lançamentos.</CardContent></Card>;

function TabelaGuias({ guias }: { guias: GuiaLR[] }) {
  if (!guias.length) return <Vazio />;
  const soma = (k: "valor" | "quitado" | "aberto") => guias.reduce((s, g) => s + g[k], 0);
  return (
    <div className="space-y-2">
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#10143D] text-white">
              <tr>
                {["Competência", "Tributo", "Código DARF", "Vencimento"].map((t) => <th key={t} className="px-3 py-2 text-left font-medium">{t}</th>)}
                {["Valor do mês", "Quitado", "Em aberto"].map((t) => <th key={t} className="px-3 py-2 text-right font-medium">{t}</th>)}
              </tr>
            </thead>
            <tbody>
              {guias.map((g) => (
                <tr key={`${g.mes}-${g.tributo}`} className={g.tributo === "IRPJ" ? "border-t-2" : "border-t"}>
                  <td className="px-3 py-1.5 font-medium">{g.tributo === "IRPJ" ? MESES[g.mes] : ""}</td>
                  <td className="px-3 py-1.5">{g.tributo}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{g.codigo}</td>
                  <td className="px-3 py-1.5">{g.valor ? fmtDia(g.vencimento) : "—"}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{g.valor ? num(g.valor) : <span className="text-muted-foreground">Suspenso</span>}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{num(g.quitado)}</td>
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums">{num(g.aberto)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 bg-muted font-semibold">
              <tr><td colSpan={4} className="px-3 py-2">Total do ano</td>{(["valor", "quitado", "aberto"] as const).map((k) => <td key={k} className="px-3 py-2 text-right tabular-nums">{num(soma(k))}</td>)}</tr>
            </tfoot>
          </table>
        </div>
      </Card>
      <p className="text-xs text-muted-foreground">Vencimento no último dia útil do mês seguinte (feriados não são considerados). O código 5993 é o da planilha do escritório; empresas obrigadas ao Lucro Real usam código próprio de IRPJ.</p>
    </div>
  );
}

function Demonstrativo({ r }: { r: ResultadoLR[] }) {
  if (!r.length) return <Vazio />;
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <CabecalhoMeses titulo="Acumulado de janeiro até o mês" n={r.length} />
          <tbody>
            {LINHAS_LR.map((l) => (
              <Fragment key={l.k}>
                {l.grupo && <LinhaGrupo titulo={l.grupo} colunas={r.length + 1} />}
                <tr className={"border-t " + (l.forte ? "font-semibold" : "")}>
                  <td className="sticky left-0 bg-card px-3 py-1.5">{l.label}</td>
                  {r.map((x, i) => <td key={i} className={"px-3 py-1.5 text-right tabular-nums " + (x[l.k] < -0.005 ? "text-destructive" : "")}>{num(x[l.k])}</td>)}
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

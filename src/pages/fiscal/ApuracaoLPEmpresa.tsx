import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, FileDown, FileUp, Loader2, Pencil, Plus, Save, SlidersHorizontal, X } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { CelulaNumero, Kpi, Painel } from "@/components/fiscal/ApuracaoUI";
import { TiposReceitaDialog } from "@/components/fiscal/TiposReceitaDialog";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import {
  CAMPOS_ENTRADA, MESES, RECEITAS_FIXAS, brl, calcularAno, guiasDoAno, importarPlanilha, mesVazio, num, quotas,
  type Guia, type MesEntrada, type ReceitasTipo, type ResultadoTrimestre, type TipoReceita,
} from "@/lib/fiscal/lucro-presumido";
import { carregarRegras, carregarTipos, extrasVazios, montarConfig, montarExtras, montarMeses, type LinhaConfigLP, type LinhaReceitaTipo } from "@/lib/fiscal/dados";
import { mudouDepois, useFechamentos } from "@/lib/fiscal/fechamento";
import { AvisoPendencias, LinhaFechamento } from "@/components/fiscal/Fechamento";
import { RegrasDialog, TrechosRegra } from "@/components/fiscal/RegrasDialog";
import { SimulacaoSimples } from "@/components/fiscal/SimulacaoSimples";

const CORES = ["#10143D", "#ED3237", "#3B82F6", "#F59E0B", "#10B981"];

const textoIss = (v: number | null) => String(Number((Number(v ?? 0.03) * 100).toFixed(4))).replace(".", ",");

export default function ApuracaoLPEmpresa() {
  const { empresaId = "", ano: anoStr = "" } = useParams();
  const ano = Number(anoStr);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { ownerUserId, user } = useAuth();

  const dados = useQuery({
    queryKey: ["fiscal-apuracao", empresaId, ano],
    queryFn: async () => {
      const [{ data: empresa, error }, { data: linhas, error: e2 }, { data: receitas, error: e3 }] = await Promise.all([
        db.from("empresas").select("id, razao_social, cnpj, aliquota_iss").eq("id", empresaId).single(),
        db.from("fiscal_apuracao_lp").select("*").eq("empresa_id", empresaId).eq("ano", ano),
        db.from("fiscal_receitas_tipo").select("empresa_id, ano, mes, tipo_id, valor").eq("empresa_id", empresaId).in("ano", [ano - 1, ano]),
      ]);
      if (error) throw error;
      if (e2) throw e2;
      if (e3) throw e3;
      const todas = (receitas ?? []) as LinhaReceitaTipo[];
      const doAno = todas.filter((l) => l.ano === ano);
      // Ano ainda sem lançamentos: já abre com os tipos usados no ano anterior
      const base = doAno.length || linhas?.length ? doAno : todas;
      return { empresa: empresa as { id: string; razao_social: string; cnpj: string | null; aliquota_iss: number | null },
        meses: montarMeses(linhas ?? []), extras: montarExtras(doAno), tiposUsados: [...new Set(base.map((l) => l.tipo_id))],
      };
    },
  });
  const tipos = useQuery({ queryKey: ["fiscal-tipos-receita"], queryFn: carregarTipos });
  const regras = useQuery({ queryKey: ["fiscal-regras"], queryFn: carregarRegras });
  const config = useQuery({
    queryKey: ["fiscal-config-lp", empresaId],
    queryFn: async () => {
      const { data, error } = await db.from("fiscal_config_lp").select("empresa_id, majora_irpj, majora_csll").eq("empresa_id", empresaId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as LinhaConfigLP | null;
    },
  });
  const fech = useFechamentos("lp", empresaId, ano);
  /** null = fechado; "" = lista de regras; id = direto na regra da receita */
  const [regraAberta, setRegraAberta] = useState<string | null>(null);

  const [meses, setMeses] = useState<MesEntrada[]>(() => Array.from({ length: 12 }, mesVazio));
  const [extras, setExtras] = useState<ReceitasTipo[]>(extrasVazios);
  const [tiposUsados, setTiposUsados] = useState<string[]>([]);
  const [tiposAberto, setTiposAberto] = useState(false);
  const [iss, setIss] = useState("3");
  const [alterado, setAlterado] = useState(false);
  const [status, setStatus] = useState<"salvo" | "salvando" | "erro">("salvo");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!dados.data) return;
    setMeses(dados.data.meses);
    setExtras(dados.data.extras);
    setTiposUsados(dados.data.tiposUsados);
    setIss(textoIss(dados.data.empresa.aliquota_iss));
    setAlterado(false); setStatus("salvo");
  }, [dados.data]);

  const aliq = (Number(iss.replace(",", ".")) || 0) / 100;
  const tiposEmpresa = useMemo(() => (tipos.data ?? []).filter((t) => tiposUsados.includes(t.id)), [tipos.data, tiposUsados]);
  const cfg = useMemo(() => montarConfig(ano, empresaId, regras.data ?? [], config.data), [ano, empresaId, regras.data, config.data]);
  const r = useMemo(() => calcularAno(meses, aliq, tiposEmpresa, extras, cfg), [meses, aliq, tiposEmpresa, extras, cfg]);

  const salvar = async () => {
    if (!dados.data || !ownerUserId) return false;
    setStatus("salvando"); setAlterado(false);
    try {
      const rows = meses.map((m, i) => ({ escritorio_id: ownerUserId, empresa_id: empresaId, ano, mes: i + 1, ...m, updated_by: user?.id, updated_at: new Date().toISOString() }));
      const { error } = await db.from("fiscal_apuracao_lp").upsert(rows, { onConflict: "empresa_id,ano,mes" });
      if (error) throw error;
      if (tiposUsados.length) {
        const receitas = tiposUsados.flatMap((tipo_id) => extras.map((e, i) => ({
          escritorio_id: ownerUserId, empresa_id: empresaId, ano, mes: i + 1, tipo_id, valor: e[tipo_id] || 0, updated_at: new Date().toISOString(),
        })));
        const { error: eT } = await db.from("fiscal_receitas_tipo").upsert(receitas, { onConflict: "empresa_id,ano,mes,tipo_id" });
        if (eT) throw eT;
      }
      if (Math.abs(aliq - Number(dados.data.empresa.aliquota_iss ?? 0.03)) > 1e-9) {
        const { data: ok, error: e } = await db.from("empresas").update({ aliquota_iss: aliq }).eq("id", empresaId).select("id");
        if (e) throw e;
        if (!ok?.length) {
          setIss(textoIss(dados.data.empresa.aliquota_iss));
          toast.warning("O ISS não foi alterado", { description: "Seu usuário não tem permissão para editar empresas. Os lançamentos foram salvos." });
        }
      }
      qc.invalidateQueries({ queryKey: ["fiscal-apuracao-ano", ano] });
      qc.invalidateQueries({ queryKey: ["fiscal-empresas"] });
      setStatus("salvo");
      return true;
    } catch (e) {
      setAlterado(true); setStatus("erro");
      toast.error(e instanceof Error ? e.message : "Erro ao salvar");
      return false;
    }
  };
  const salvarRef = useRef(salvar);
  salvarRef.current = salvar;

  // Salvamento automático 1,5 s depois da última edição
  useEffect(() => {
    if (!alterado) return;
    const t = setTimeout(() => salvarRef.current(), 1500);
    return () => clearTimeout(t);
  }, [alterado, meses, extras, tiposUsados, iss]);

  if (dados.isLoading || tipos.isLoading || regras.isLoading || config.isLoading || fech.carregando) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (dados.error || tipos.error || regras.error || config.error || fech.erro || !dados.data) return <p className="text-sm text-destructive">Não foi possível carregar a apuração. Verifique se a migração foi aplicada.</p>;
  const { empresa } = dados.data;

  const editar = (i: number, k: keyof MesEntrada, v: number | null) => {
    setMeses((ms) => ms.map((m, j) => (j === i ? { ...m, [k]: v ?? 0 } : m)));
    setAlterado(true);
  };
  const editarTipo = (i: number, id: string, v: number | null) => {
    setExtras((es) => es.map((e, j) => (j === i ? { ...e, [id]: v ?? 0 } : e)));
    setAlterado(true);
  };
  const usarTipo = (t: TipoReceita) => { setTiposUsados((u) => (u.includes(t.id) ? u : [...u, t.id])); setAlterado(true); };
  const removerTipo = async (t: TipoReceita) => {
    const total = extras.reduce((s, e) => s + (e[t.id] || 0), 0);
    if (extras.some((e, i) => e[t.id] && fech.fechados.has(i))) { toast.error(`"${t.nome}" tem valor em mês encerrado. Reabra o mês para remover.`); return; }
    if (total && !window.confirm(`Remover "${t.nome}" desta apuração? Os valores de ${ano} (${brl(total)}) serão apagados.`)) return;
    const { error } = await db.from("fiscal_receitas_tipo").delete().eq("empresa_id", empresaId).eq("ano", ano).eq("tipo_id", t.id);
    if (error) { toast.error(error.message); return; }
    setTiposUsados((u) => u.filter((id) => id !== t.id));
    setExtras((es) => es.map(({ [t.id]: _, ...resto }) => resto));
    setAlterado(true);
  };

  const importar = async (f: File) => {
    try {
      const { meses: novos } = await importarPlanilha(f);
      setMeses((ms) => novos.map((n, i) => (fech.fechados.has(i) ? ms[i] : n))); setAlterado(true);
      toast.success("Planilha importada. Salvando…", { description: fech.fechados.size ? "Os meses encerrados não foram alterados." : undefined });
    } catch {
      toast.error("Não foi possível ler a planilha.");
    }
  };

  const exportarPdf = async () => {
    if ((alterado || status === "erro") && !(await salvar())) { toast.error("Não foi possível salvar. O relatório não foi gerado."); return; }
    try {
      const { gerarRelatorioApuracao } = await import("@/lib/fiscal/apuracao-pdf");
      gerarRelatorioApuracao({ empresa, ano, aliquotaIss: aliq, meses, tipos: tiposEmpresa, extras, cfg }).save(`Apuracao_LP_${empresa.razao_social.replace(/[^\w]+/g, "_")}_${ano}.pdf`);
      toast.success("Relatório gerado. Confira a pasta de downloads.");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Depois de uma nova publicação, a aba aberta pode pedir um arquivo que não existe mais
      if (/dynamically imported module|Importing a module script failed|Failed to fetch/i.test(msg)) {
        toast.error("O sistema foi atualizado. Recarregando a página…");
        setTimeout(() => window.location.reload(), 1200);
      } else {
        toast.error("Não foi possível gerar o PDF", { description: msg });
      }
    }
  };

  const anos = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 3 + i);
  const graficoMensal = r.mensal.map((m, i) => {
    const t = r.trimestral[Math.floor(i / 3)];
    const fim = i % 3 === 2;
    return { mes: MESES[i], IRPJ: fim ? t.irPagar : 0, CSLL: fim ? t.csllPagar : 0, PIS: m.pis, COFINS: m.cofins, ISS: m.iss };
  });
  const composicao = [
    { name: "IRPJ", value: r.totais.irpj }, { name: "CSLL", value: r.totais.csll },
    { name: "PIS", value: r.totais.pis }, { name: "COFINS", value: r.totais.cofins }, { name: "ISS", value: r.totais.iss },
  ];
  const receitaTri = r.trimestral.map((t, i) => ({ tri: `${i + 1}º Tri`, Mercadorias: t.receitaMercadorias, Serviços: t.receitaServicos, Outras: t.receitaOutros }));
  const temOutros = r.trimestral.some((t) => t.receitaOutros);
  const guias = guiasDoAno(r, ano);
  const valoresDoMes = (m: number): Record<string, number> => Object.fromEntries(guias.filter((g) => g.mes === m).map((g) => [g.tributo, Math.round(g.valor * 100) / 100]));
  const encerrar = async (ms: number[]) => { if (alterado && !(await salvar())) return; await fech.encerrar(ms, valoresDoMes); };
  const divergentes = [...fech.fechados].sort((a, b) => a - b).map((m) => ({ m, tributos: mudouDepois(fech.porMes.get(m), valoresDoMes(m)) })).filter((x) => x.tributos.length);
  const kfmt = (v: number) => (v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + "k";

  return (
    <div className="space-y-6">
      <Link to="/fiscal/apuracao-lp" className="inline-flex items-center text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="mr-1 h-4 w-4" />Apuração Lucro Presumido</Link>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-primary">Apuração Lucro Presumido</p>
          <h1 className="text-2xl font-bold">{empresa.razao_social}</h1>
          <p className="text-sm text-muted-foreground">CNPJ {empresa.cnpj || "—"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={anoStr} onValueChange={(v) => navigate(`/fiscal/apuracao-lp/${empresaId}/${v}`)}>
            <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
            <SelectContent>{anos.map((a) => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}</SelectContent>
          </Select>
          <div className="flex items-center gap-1 rounded-md border bg-card px-2">
            <span className="text-sm text-muted-foreground">ISS %</span>
            <Input className="h-8 w-14 border-0 px-1 shadow-none focus-visible:ring-0" value={iss} onChange={(e) => { setIss(e.target.value); setAlterado(true); }} />
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,.xls" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importar(f); e.target.value = ""; }} />
          <Button variant="outline" onClick={() => setRegraAberta("")}><SlidersHorizontal className="mr-2 h-4 w-4" />Regras</Button>
          <Button variant="outline" onClick={() => setTiposAberto(true)}><Plus className="mr-2 h-4 w-4" />Tipos de receita</Button>
          <Button variant="outline" onClick={() => fileRef.current?.click()}><FileUp className="mr-2 h-4 w-4" />Importar Excel</Button>
          <Button onClick={exportarPdf} disabled={status === "salvando"}><FileDown className="mr-2 h-4 w-4" />Relatório PDF</Button>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            {status === "erro" ? <span className="text-destructive">Erro ao salvar</span>
              : alterado || status === "salvando" ? <><Save className="h-3.5 w-3.5" />Salvando…</>
              : <><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />Tudo salvo</>}
          </span>
        </div>
      </div>

      <AvisoPendencias ano={ano} fechados={fech.fechados} onEncerrarTodos={encerrar} />
      {divergentes.length > 0 && (
        <p className="rounded-lg border border-amber-500 bg-amber-500/10 px-4 py-3 text-sm">
          <b>O imposto mudou depois do encerramento:</b> {divergentes.map((d) => `${MESES[d.m]} (${d.tributos.map((t) => `${t} era ${brl(fech.porMes.get(d.m)?.valores?.[t] ?? 0)}`).join(", ")})`).join("; ")}. Confira e, se estiver certo, reabra e encerre de novo.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi titulo="Receita total" valor={brl(r.totais.receita)} />
        <Kpi titulo="Total de impostos" valor={brl(r.totais.impostos)} destaque />
        <Kpi titulo="Carga tributária" valor={(r.totais.carga * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%"} />
        <Kpi titulo="IRPJ + CSLL" valor={brl(r.totais.irpj + r.totais.csll)} />
      </div>

      <Tabs defaultValue="lancamentos">
        <TabsList>
          <TabsTrigger value="lancamentos">Lançamentos</TabsTrigger>
          <TabsTrigger value="recolher">A recolher</TabsTrigger>
          <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
          <TabsTrigger value="tabela">Demonstrativos</TabsTrigger>
          <TabsTrigger value="simulacao">Simulação Simples</TabsTrigger>
        </TabsList>

        <TabsContent value="lancamentos" className="mt-4">
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[#10143D] text-white">
                  <tr>
                    <th className="sticky left-0 z-10 min-w-56 bg-[#10143D] px-3 py-2 text-left font-medium">Lançamento</th>
                    {MESES.map((m) => <th key={m} className="min-w-28 px-2 py-2 text-right font-medium">{m}</th>)}
                  </tr>
                </thead>
                <tbody>
                  <LinhaFechamento ano={ano} fechados={fech.fechados} onEncerrar={(m) => encerrar([m])} onReabrir={fech.reabrir} />
                  {CAMPOS_ENTRADA.map((c) => (
                    <Fragment key={c.key}>
                      <tr className="border-t">
                        <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                          {(RECEITAS_FIXAS as readonly string[]).includes(c.key) ? (
                            <span className="flex items-center justify-between gap-2">
                              <span>{c.label}<TrechosRegra receita={c.key} tipos={tiposEmpresa} iss={aliq} cfg={cfg} /></span>
                              <BotaoRegra nome={c.label} onClick={() => setRegraAberta(c.key)} />
                            </span>
                          ) : c.label}
                        </td>
                        {meses.map((m, i) => <td key={i} className="px-1 py-1"><CelulaNumero rotulo={`${c.label}, ${MESES[i]}`} valor={m[c.key]} travada={fech.fechados.has(i)} onChange={(v) => editar(i, c.key, v)} /></td>)}
                      </tr>
                      {c.key === "rec_exterior" && (
                        <>
                          {tiposEmpresa.map((t) => (
                            <tr key={t.id} className="border-t">
                              <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                                <span className="flex items-center justify-between gap-2">
                                  <span>{t.nome}<TrechosRegra receita={t.id} tipos={tiposEmpresa} iss={aliq} cfg={cfg} /></span>
                                  <span className="flex items-center gap-2"><BotaoRegra nome={t.nome} onClick={() => setRegraAberta(t.id)} /><button type="button" className="text-muted-foreground hover:text-destructive" title={`Remover ${t.nome}`} aria-label={`Remover ${t.nome}`} onClick={() => removerTipo(t)}><X className="h-3.5 w-3.5" /></button></span>
                                </span>
                              </td>
                              {extras.map((e, i) => <td key={i} className="px-1 py-1"><CelulaNumero rotulo={`${t.nome}, ${MESES[i]}`} valor={e[t.id] ?? 0} travada={fech.fechados.has(i)} onChange={(v) => editarTipo(i, t.id, v)} /></td>)}
                            </tr>
                          ))}
                          <tr className="border-t">
                            <td className="sticky left-0 z-10 bg-card px-1 py-1" colSpan={1}>
                              <Button variant="ghost" size="sm" className="text-primary" onClick={() => setTiposAberto(true)}><Plus className="mr-1 h-4 w-4" />Adicionar tipo de receita</Button>
                            </td>
                            <td colSpan={12} />
                          </tr>
                        </>
                      )}
                      {c.key === "rec_aplicacoes" && (
                        <tr className="border-t-2 border-[#10143D]/30 bg-muted/60 font-semibold">
                          <td className="sticky left-0 z-10 bg-muted px-3 py-2">
                            Total da receita
                            <span className="block text-xs font-normal text-muted-foreground">Ano: {brl(r.totais.receita)}</span>
                          </td>
                          {r.mensal.map((x, i) => <td key={i} className="px-3 py-2 text-right tabular-nums">{num(x.totalReceitas)}</td>)}
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="mt-2 text-xs text-muted-foreground">Valores em reais. Retenções e PERSE de IR/CSLL são somados no trimestre. Os dados são salvos automaticamente.</p>
        </TabsContent>

        <TabsContent value="recolher" className="mt-4">
          <TabelaGuias guias={guias} />
        </TabsContent>

        <TabsContent value="dashboard" className="mt-4 grid gap-4 lg:grid-cols-3">
          <Painel titulo="Impostos por mês" className="lg:col-span-2">
            <ResponsiveContainer width="100%" height={320}>
              <BarChart data={graficoMensal}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="mes" fontSize={12} />
                <YAxis fontSize={11} tickFormatter={kfmt} />
                <Tooltip formatter={(v: number) => brl(v)} />
                <Legend />
                {["IRPJ", "CSLL", "PIS", "COFINS", "ISS"].map((k, i) => <Bar key={k} dataKey={k} stackId="a" fill={CORES[i]} />)}
              </BarChart>
            </ResponsiveContainer>
          </Painel>
          <Painel titulo="Composição dos impostos">
            <ResponsiveContainer width="100%" height={320}>
              <PieChart>
                <Pie data={composicao} dataKey="value" nameKey="name" innerRadius={60} outerRadius={100} paddingAngle={2}>
                  {composicao.map((_, i) => <Cell key={i} fill={CORES[i]} />)}
                </Pie>
                <Tooltip formatter={(v: number) => brl(v)} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </Painel>
          <Painel titulo="Receita por trimestre" className="lg:col-span-2">
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={receitaTri}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="tri" fontSize={12} />
                <YAxis fontSize={11} tickFormatter={kfmt} />
                <Tooltip formatter={(v: number) => brl(v)} />
                <Legend />
                <Bar dataKey="Mercadorias" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Serviços" fill="#10143D" radius={[4, 4, 0, 0]} />
                {temOutros && <Bar dataKey="Outras" fill="#F59E0B" radius={[4, 4, 0, 0]} />}
              </BarChart>
            </ResponsiveContainer>
          </Painel>
          <Painel titulo="Totais do ano">
            <ul className="space-y-2 text-sm">
              {composicao.map((c, i) => (
                <li key={c.name} className="flex items-center justify-between">
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: CORES[i] }} />{c.name}</span>
                  <span className="font-medium tabular-nums">{brl(c.value)}</span>
                </li>
              ))}
              <li className="flex justify-between border-t pt-2 font-semibold"><span>Total</span><span className="tabular-nums text-primary">{brl(r.totais.impostos)}</span></li>
            </ul>
          </Painel>
        </TabsContent>

        <TabsContent value="tabela" className="mt-4 space-y-6">
          <TabelaTrimestral tri={r.trimestral} />
          <TabelaMensal r={r} />
        </TabsContent>

        <TabsContent value="simulacao" className="mt-4">
          <SimulacaoSimples empresaId={empresaId} ano={ano} meses={meses} extras={extras} iss={aliq} tipos={tiposEmpresa} cfg={cfg} />
        </TabsContent>
      </Tabs>

      <RegrasDialog aberto={regraAberta !== null} receitaInicial={regraAberta || null} onOpenChange={(o) => { if (!o) setRegraAberta(null); }}
        empresaId={empresaId} ano={ano} iss={aliq} tipos={tiposEmpresa} cfg={cfg} />
      <TiposReceitaDialog aberto={tiposAberto} onOpenChange={setTiposAberto} tipos={tipos.data ?? []} emUso={tiposUsados} onUsar={usarTipo} />
    </div>
  );
}

const fmtDia = (d: string | null) => (d ? d.split("-").reverse().join("/") : "conforme município");

function TabelaGuias({ guias }: { guias: Guia[] }) {
  const hoje = new Date().toISOString().slice(0, 10);
  const comValor = guias.filter((g) => g.valor > 0.004);
  const porMes = MESES.map((_, m) => comValor.filter((g) => g.mes === m)).map((l, m) => ({ m, l })).filter((x) => x.l.length);
  const total = comValor.reduce((s, g) => s + g.valor, 0);
  const proxima = comValor.filter((g) => g.vencimento && g.vencimento >= hoje).sort((a, b) => a.vencimento!.localeCompare(b.vencimento!))[0];
  const proximas = proxima ? comValor.filter((g) => g.vencimento === proxima.vencimento) : [];
  if (!comValor.length) return <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">Nenhum imposto a recolher com os lançamentos atuais.</CardContent></Card>;
  return (
    <div className="space-y-4">
      {proxima && (
        <Card className="border-primary/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Próximo vencimento · {fmtDia(proxima.vencimento)}</p>
              <p className="text-sm">{proximas.map((g) => `${g.tributo} ${MESES[g.mes]}`).join(" · ")}</p>
            </div>
            <p className="text-2xl font-semibold tabular-nums text-primary">{brl(proximas.reduce((s, g) => s + g.valor, 0))}</p>
          </CardContent>
        </Card>
      )}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#10143D] text-white">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Competência</th>
                <th className="px-3 py-2 text-left font-medium">Tributo</th>
                <th className="px-3 py-2 text-left font-medium">Código DARF</th>
                <th className="px-3 py-2 text-left font-medium">Vencimento</th>
                <th className="px-3 py-2 text-right font-medium">Valor a recolher</th>
              </tr>
            </thead>
            <tbody>
              {porMes.map(({ m, l }) => (
                <Fragment key={m}>
                  {l.map((g, i) => {
                    const vencida = g.vencimento && g.vencimento < hoje;
                    return (
                      <tr key={g.tributo} className={"border-t " + (i === 0 ? "border-t-2" : "")}>
                        <td className="px-3 py-1.5 font-medium">{i === 0 ? MESES[m] : ""}</td>
                        <td className="px-3 py-1.5">{g.tributo}{(g.tributo === "IRPJ" || g.tributo === "CSLL") && <span className="text-xs text-muted-foreground"> · {Math.floor(m / 3) + 1}º tri (quota única)</span>}</td>
                        <td className="px-3 py-1.5 text-muted-foreground">{g.codigo}</td>
                        <td className={"px-3 py-1.5 " + (vencida ? "text-muted-foreground" : "")}>{fmtDia(g.vencimento)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{num(g.valor)}</td>
                      </tr>
                    );
                  })}
                  <tr className="bg-muted/50 text-xs">
                    <td colSpan={4} className="px-3 py-1 text-right text-muted-foreground">Total de {MESES[m]}</td>
                    <td className="px-3 py-1 text-right font-semibold tabular-nums">{num(l.reduce((s, g) => s + g.valor, 0))}</td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
            <tfoot className="border-t-2 bg-muted font-semibold">
              <tr><td colSpan={4} className="px-3 py-2">Total a recolher no ano</td><td className="px-3 py-2 text-right tabular-nums">{num(total)}</td></tr>
            </tfoot>
          </table>
        </div>
      </Card>
      <p className="text-xs text-muted-foreground">Vencimentos ajustados para fim de semana; feriados não são considerados. IRPJ e CSLL em quota única (podem ser pagos em até 3 quotas, nenhuma abaixo de R$ 1.000; ver Demonstrativos).</p>
    </div>
  );
}

const textoQuotas = (v: number) => { const q = quotas(v); return q.length ? `${q.length}x ${num(q[0])}` : "quota única"; };

function BotaoRegra({ nome, onClick }: { nome: string; onClick: () => void }) {
  return <button type="button" className="shrink-0 text-muted-foreground hover:text-primary" title={`Mudar a regra de ${nome}`} aria-label={`Mudar a regra de ${nome}`} onClick={onClick}><Pencil className="h-3.5 w-3.5" /></button>;
}

const LINHAS_TRI: { k: keyof ResultadoTrimestre; label: string; forte?: boolean; grupo?: string; opcional?: boolean }[] = [
  { k: "receitaMercadorias", label: "Receita acumulada no trimestre - Mercadorias", grupo: "IRPJ" },
  { k: "receitaServicos", label: "Receita acumulada no trimestre - Serviços" },
  { k: "receitaOutros", label: "Receita acumulada no trimestre - Outras presunções", opcional: true },
  { k: "receitaTotal", label: "Total receitas acumuladas no trimestre", forte: true },
  { k: "ateLimite", label: "Receita até R$ 1.250.000,00" },
  { k: "excedente", label: "Excedente R$ 1.250.000,00" },
  { k: "excedenteComercio", label: "Excedente - Comércio" },
  { k: "excedenteServico", label: "Excedente - Serviço" },
  { k: "excedenteOutros", label: "Excedente - Outras presunções", opcional: true },
  { k: "bcIr32", label: "BC IR 32% - Serviços" },
  { k: "bcIr352", label: "BC IR 35,2% - Serviços" },
  { k: "bcIr8", label: "BC IR 8% - Comércio" },
  { k: "bcIr88", label: "BC IR 8,8% - Comércio" },
  { k: "bcIrOutros", label: "BC IR - Outras presunções", opcional: true },
  { k: "outrasReceitas", label: "Outras receitas" },
  { k: "baseIr", label: "Base de cálculo presumida do IR", forte: true },
  { k: "irpj15", label: "IRPJ 15%" },
  { k: "baseAdicional", label: "Base de cálculo adicional IR 10%" },
  { k: "adicional10", label: "Adicional IR 10%" },
  { k: "totalIr", label: "Total IR a provisionar" },
  { k: "perseIr", label: "PERSE Lei 14.148/2021" },
  { k: "retencaoIr", label: "Retenção" },
  { k: "irPagar", label: "IR a pagar (quota única) - DARF 2089", forte: true },
  { k: "csllMercadorias", label: "Lucro presumido CSLL - Mercadorias", grupo: "CSLL" },
  { k: "csllServicos", label: "Lucro presumido CSLL - Serviços" },
  { k: "csllOutros", label: "Lucro presumido CSLL - Outras presunções", opcional: true },
  { k: "outrasReceitas", label: "Outras receitas" },
  { k: "baseCsll", label: "Base de cálculo presumida da CSLL", forte: true },
  { k: "csll9", label: "CSLL 9%" },
  { k: "perseCsll", label: "PERSE Lei 14.148/2021" },
  { k: "retencaoCsll", label: "CSLL a deduzir" },
  { k: "csllPagar", label: "CSLL a pagar (quota única) - DARF 2372", forte: true },
];

function TabelaTrimestral({ tri }: { tri: ResultadoTrimestre[] }) {
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-[#10143D] text-white">
            <tr>
              <th className="px-3 py-2 text-left font-medium">IRPJ e CSLL trimestral</th>
              {tri.map((_, i) => <th key={i} className="px-3 py-2 text-right font-medium">{i + 1}º Trimestre</th>)}
              <th className="px-3 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {LINHAS_TRI.filter((l) => !l.opcional || tri.some((t) => t[l.k])).map((l, idx) => (
              <Fragment key={idx}>
                {l.grupo && <tr className="bg-muted"><td colSpan={6} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-[#ED3237]">{l.grupo}</td></tr>}
                <tr className={"border-t " + (l.forte ? "font-semibold" : "")}>
                  <td className="px-3 py-1.5">{l.label}</td>
                  {tri.map((t, i) => <td key={i} className="px-3 py-1.5 text-right tabular-nums">{num(t[l.k])}</td>)}
                  <td className="px-3 py-1.5 text-right tabular-nums">{num(tri.reduce((s, t) => s + t[l.k], 0))}</td>
                </tr>
              </Fragment>
            ))}
            <tr className="border-t bg-muted/60">
              <td className="px-3 py-1.5">IR em quotas (cada)</td>
              {tri.map((t, i) => <td key={i} className="px-3 py-1.5 text-right tabular-nums">{textoQuotas(t.irPagar)}</td>)}
              <td />
            </tr>
            <tr className="border-t bg-muted/60">
              <td className="px-3 py-1.5">CSLL em quotas (cada)</td>
              {tri.map((t, i) => <td key={i} className="px-3 py-1.5 text-right tabular-nums">{textoQuotas(t.csllPagar)}</td>)}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function TabelaMensal({ r }: { r: ReturnType<typeof calcularAno> }) {
  const linhas: { label: string; v: (i: number) => number; forte?: boolean }[] = [
    { label: "Total receitas vendas", v: (i) => r.mensal[i].totalReceitas },
    { label: "Base de cálculo PIS", v: (i) => r.mensal[i].basePis },
    { label: "PIS - DARF 8109", v: (i) => r.mensal[i].pis, forte: true },
    { label: "Base de cálculo COFINS", v: (i) => r.mensal[i].baseCofins },
    { label: "COFINS - DARF 2172", v: (i) => r.mensal[i].cofins, forte: true },
    { label: "Base de cálculo ISS", v: (i) => r.mensal[i].baseIss },
    { label: "ISS", v: (i) => r.mensal[i].iss, forte: true },
  ];
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-[#10143D] text-white">
            <tr>
              <th className="sticky left-0 min-w-56 bg-[#10143D] px-3 py-2 text-left font-medium">PIS, COFINS e ISS mensal</th>
              {MESES.map((m) => <th key={m} className="min-w-28 px-3 py-2 text-right font-medium">{m}</th>)}
              <th className="min-w-32 px-3 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.label} className={"border-t " + (l.forte ? "font-semibold" : "")}>
                <td className="sticky left-0 bg-card px-3 py-1.5">{l.label}</td>
                {MESES.map((_, i) => <td key={i} className="px-3 py-1.5 text-right tabular-nums">{num(l.v(i))}</td>)}
                <td className="px-3 py-1.5 text-right tabular-nums">{num(MESES.reduce((s, _, i) => s + l.v(i), 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

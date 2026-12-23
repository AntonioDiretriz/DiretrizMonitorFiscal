import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, CheckCircle2, Clock, FileUp, HandCoins, Loader2, RotateCcw, Search, Trash2, Upload, Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ExportButton } from "@/components/ExportButton";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import {
  acharCabecalho, chaveRecebimento, conciliar, detectarFaturamento, detectarRecebimento, lerTabela, montarFaturamento,
  montarRecebimentos, separarJaBaixados, separarNovos, situacao, type Aplicado, type CampoFaturamento, type CampoRecebimento, type ItemFaturamento, type ItemRecebimento,
  type Mapa,
} from "@/lib/financeiro/receber";

type Conta = {
  id: string; cliente: string; documento: string | null; numero: string | null; competencia: string | null;
  data_emissao: string | null; data_vencimento: string; valor: number; valor_recebido: number;
  data_recebimento: string | null; status: "aberto" | "parcial" | "recebido"; baixa_regra: string | null;
};
type Filtro = "pendentes" | "vencidas" | "avencer" | "recebidas" | "todas";

const moeda = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const fmtDoc = (d: string | null) => !d ? "" : d.length === 14
  ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")
  : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4") : d;
const saldo = (c: Conta) => Math.round((Number(c.valor) - Number(c.valor_recebido)) * 100) / 100;

const SITUACAO = {
  aberto: { label: "A vencer", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  parcial: { label: "Parcial", cls: "bg-amber-100 text-amber-800 border-amber-200" },
  vencido: { label: "Vencida · cobrar", cls: "bg-red-100 text-red-700 border-red-200" },
  recebido: { label: "Recebida", cls: "bg-emerald-100 text-emerald-700 border-emerald-200" },
};

export default function ContasReceber() {
  const { ownerUserId, podeIncluir, podeEditar, podeExcluir } = useAuth();
  const qc = useQueryClient();
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("pendentes");
  const [importar, setImportar] = useState<"faturamento" | "recebimentos" | null>(null);
  const [baixando, setBaixando] = useState<Conta | null>(null);
  const hoje = hojeISO();

  const contas = useQuery({
    queryKey: ["contas_receber", ownerUserId],
    enabled: !!ownerUserId,
    queryFn: async () => {
      const todas: Conta[] = [];
      for (let de = 0; ; de += 1000) {
        const { data, error } = await db.from("contas_receber").select("*").eq("user_id", ownerUserId)
          .order("data_vencimento").range(de, de + 999);
        if (error) throw error;
        todas.push(...((data ?? []) as Conta[]));
        if (!data || data.length < 1000) break;
      }
      return todas;
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["contas_receber"] });
  const lista = contas.data ?? [];
  const sit = (c: Conta) => situacao({ status: c.status, vencimento: c.data_vencimento }, hoje);

  const resumo = useMemo(() => {
    const vencidas = lista.filter((c) => sit(c) === "vencido");
    const mes = hoje.slice(0, 7);
    return {
      aReceber: lista.filter((c) => c.status !== "recebido" && sit(c) !== "vencido").reduce((s, c) => s + saldo(c), 0),
      vencidas: vencidas.reduce((s, c) => s + saldo(c), 0),
      qtdVencidas: vencidas.length,
      clientesVencidos: new Set(vencidas.map((c) => c.documento || c.cliente.toUpperCase())).size,
      recebidoMes: lista.filter((c) => c.data_recebimento?.startsWith(mes)).reduce((s, c) => s + Number(c.valor_recebido), 0),
    };
  }, [lista, hoje]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Clientes com pendência (vencidas e não recebidas), para cobrança. */
  const cobrar = useMemo(() => {
    const m = new Map<string, { cliente: string; documento: string | null; qtd: number; total: number; maisAntigo: string; numeros: string[] }>();
    for (const c of lista.filter((x) => sit(x) === "vencido")) {
      const k = c.documento || c.cliente.toUpperCase();
      const g = m.get(k) ?? { cliente: c.cliente, documento: c.documento, qtd: 0, total: 0, maisAntigo: c.data_vencimento, numeros: [] };
      g.qtd++; g.total += saldo(c);
      if (c.data_vencimento < g.maisAntigo) g.maisAntigo = c.data_vencimento;
      if (c.numero) g.numeros.push(c.numero);
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => a.maisAntigo.localeCompare(b.maisAntigo));
  }, [lista, hoje]); // eslint-disable-line react-hooks/exhaustive-deps

  const visiveis = useMemo(() => {
    const t = busca.trim().toLowerCase();
    const td = t.replace(/\D/g, "");
    return lista.filter((c) => {
      const st = sit(c);
      const ok = filtro === "todas" ? true
        : filtro === "pendentes" ? st !== "recebido"
          : filtro === "vencidas" ? st === "vencido"
            : filtro === "avencer" ? st === "aberto" || st === "parcial"
              : st === "recebido";
      return ok && (!t || c.cliente.toLowerCase().includes(t) || (c.numero ?? "").toLowerCase().includes(t) || (!!td && (c.documento ?? "").includes(td)));
    });
  }, [lista, filtro, busca, hoje]); // eslint-disable-line react-hooks/exhaustive-deps

  const estornar = async (c: Conta) => {
    if (!confirm(`Desfazer a baixa de ${c.cliente} (${moeda(Number(c.valor_recebido))})?`)) return;
    const { error } = await db.from("contas_receber").update({
      valor_recebido: 0, status: "aberto", data_recebimento: null, baixa_regra: null, baixa_importacao_id: null,
    }).eq("id", c.id);
    if (error) toast.error(error.message); else { toast.success("Baixa desfeita."); refresh(); }
  };
  const excluir = async (c: Conta) => {
    if (!confirm(`Excluir a conta de ${c.cliente} (${moeda(Number(c.valor))})?`)) return;
    const { error } = await db.from("contas_receber").delete().eq("id", c.id);
    if (error) toast.error(error.message); else refresh();
  };

  if (contas.error) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Contas a Receber</h1>
        <p className="text-sm text-destructive">Não foi possível carregar. Verifique se a migração <b>20261217_contas_receber.sql</b> foi aplicada no Supabase.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><HandCoins className="h-6 w-6 text-primary" />Contas a Receber</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Importe o relatório de faturamento do mês para gerar as contas a receber. Depois importe o relatório de recebimentos de um período:
            a baixa é automática e o que ficar pendente aparece para cobrança.
          </p>
        </div>
        {podeIncluir && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setImportar("faturamento")}><FileUp className="mr-2 h-4 w-4" />Importar faturamento</Button>
            <Button variant="outline" onClick={() => setImportar("recebimentos")} disabled={!lista.some((c) => c.status !== "recebido")}>
              <Upload className="mr-2 h-4 w-4" />Importar recebimentos
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        <Card><CardContent className="p-4">
          <p className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3.5 w-3.5" />A vencer</p>
          <p className="text-2xl font-bold">{moeda(resumo.aReceber)}</p>
        </CardContent></Card>
        <Card className={resumo.qtdVencidas ? "border-red-300" : ""}><CardContent className="p-4">
          <p className="flex items-center gap-1 text-xs text-muted-foreground"><AlertTriangle className="h-3.5 w-3.5" />Vencidas (cobrar)</p>
          <p className="text-2xl font-bold text-red-600">{moeda(resumo.vencidas)}</p>
          <p className="text-xs text-muted-foreground">{resumo.qtdVencidas} conta(s) · {resumo.clientesVencidos} cliente(s)</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="h-3.5 w-3.5" />Recebido no mês</p>
          <p className="text-2xl font-bold text-emerald-600">{moeda(resumo.recebidoMes)}</p>
        </CardContent></Card>
      </div>

      {cobrar.length > 0 && (
        <Card className="border-red-300 bg-red-50/60">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-semibold text-red-700">
                <AlertTriangle className="h-5 w-5" />{cobrar.length} cliente(s) com pendência · {moeda(resumo.vencidas)} para cobrar
              </h2>
              <ExportButton
                data={cobrar} filename={`cobranca_${hoje}`} title="Clientes com pendência"
                columns={[
                  { header: "Cliente", value: (r) => r.cliente, width: 3 },
                  { header: "CNPJ/CPF", value: (r) => fmtDoc(r.documento), width: 2 },
                  { header: "Contas", value: (r) => r.qtd },
                  { header: "Nºs", value: (r) => r.numeros.join(", "), width: 2 },
                  { header: "Vencida desde", value: (r) => dataBR(r.maisAntigo) },
                  { header: "Dias de atraso", value: (r) => diasEntre(r.maisAntigo, hoje) },
                  { header: "Total em aberto", value: (r) => r.total.toFixed(2).replace(".", ",") },
                ]}
              />
            </div>
            <div className="max-h-72 overflow-y-auto rounded-md border bg-background">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Contas</th><th className="px-3 py-2">Vencida desde</th><th className="px-3 py-2 text-right">Em aberto</th></tr>
                </thead>
                <tbody>
                  {cobrar.map((g) => (
                    <tr key={g.documento || g.cliente} className="cursor-pointer border-t hover:bg-muted/50"
                      onClick={() => { setFiltro("vencidas"); setBusca(g.documento || g.cliente); }}>
                      <td className="px-3 py-2"><span className="font-medium">{g.cliente}</span>{g.documento && <span className="block text-xs text-muted-foreground">{fmtDoc(g.documento)}</span>}</td>
                      <td className="px-3 py-2">{g.qtd}{g.numeros.length ? <span className="text-xs text-muted-foreground"> · nº {g.numeros.slice(0, 3).join(", ")}{g.numeros.length > 3 ? "…" : ""}</span> : null}</td>
                      <td className="px-3 py-2">{dataBR(g.maisAntigo)} <span className="text-xs text-red-600">({diasEntre(g.maisAntigo, hoje)} dias)</span></td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{moeda(g.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar cliente, CNPJ ou nº" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <Select value={filtro} onValueChange={(v) => setFiltro(v as Filtro)}>
          <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="pendentes">Pendentes (não recebidas)</SelectItem>
            <SelectItem value="vencidas">Vencidas (cobrar)</SelectItem>
            <SelectItem value="avencer">A vencer</SelectItem>
            <SelectItem value="recebidas">Recebidas</SelectItem>
            <SelectItem value="todas">Todas</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">{visiveis.length} conta(s) · {moeda(visiveis.reduce((s, c) => s + (filtro === "recebidas" ? Number(c.valor_recebido) : saldo(c)), 0))}</span>
        <div className="ml-auto">
          <ExportButton data={visiveis} filename={`contas_receber_${hoje}`} title="Contas a receber" columns={[
            { header: "Cliente", value: (c) => c.cliente, width: 3 },
            { header: "CNPJ/CPF", value: (c) => fmtDoc(c.documento), width: 2 },
            { header: "Nº", value: (c) => c.numero },
            { header: "Competência", value: (c) => c.competencia },
            { header: "Vencimento", value: (c) => dataBR(c.data_vencimento) },
            { header: "Valor", value: (c) => Number(c.valor).toFixed(2).replace(".", ",") },
            { header: "Recebido", value: (c) => Number(c.valor_recebido).toFixed(2).replace(".", ",") },
            { header: "Recebido em", value: (c) => dataBR(c.data_recebimento) },
            { header: "Situação", value: (c) => SITUACAO[sit(c)].label },
          ]} />
        </div>
      </div>

      {contas.isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : lista.length === 0 ? (
        <Card><CardContent className="p-12 text-center text-sm text-muted-foreground">
          Nenhuma conta a receber ainda. Clique em <b>Importar faturamento</b> e escolha o relatório do mês (Excel, CSV ou PDF).
        </CardContent></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#10143D] text-left text-white">
                <tr>
                  <th className="px-3 py-2 font-medium">Cliente</th>
                  <th className="px-3 py-2 font-medium">Nº</th>
                  <th className="px-3 py-2 font-medium">Competência</th>
                  <th className="px-3 py-2 font-medium">Vencimento</th>
                  <th className="px-3 py-2 text-right font-medium">Valor</th>
                  <th className="px-3 py-2 text-right font-medium">Recebido</th>
                  <th className="px-3 py-2 font-medium">Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visiveis.map((c) => {
                  const st = sit(c);
                  return (
                    <tr key={c.id} className="border-t">
                      <td className="px-3 py-2"><span className="font-medium">{c.cliente}</span>{c.documento && <span className="block text-xs text-muted-foreground">{fmtDoc(c.documento)}</span>}</td>
                      <td className="px-3 py-2">{c.numero || "—"}</td>
                      <td className="px-3 py-2">{c.competencia || "—"}</td>
                      <td className="px-3 py-2">{dataBR(c.data_vencimento)}{st === "vencido" && <span className="block text-xs text-red-600">{diasEntre(c.data_vencimento, hoje)} dias de atraso</span>}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{moeda(Number(c.valor))}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {Number(c.valor_recebido) > 0 ? moeda(Number(c.valor_recebido)) : "—"}
                        {c.data_recebimento && <span className="block text-xs text-muted-foreground" title={c.baixa_regra ? `Baixa: ${c.baixa_regra}` : undefined}>em {dataBR(c.data_recebimento)}</span>}
                      </td>
                      <td className="px-3 py-2"><Badge variant="outline" className={SITUACAO[st].cls}>{SITUACAO[st].label}</Badge></td>
                      <td className="whitespace-nowrap px-2 py-2 text-right">
                        {podeEditar && c.status !== "recebido" && <Button size="sm" variant="outline" onClick={() => setBaixando(c)}>Baixar</Button>}
                        {podeEditar && Number(c.valor_recebido) > 0 && (
                          <Button size="icon" variant="ghost" title="Desfazer baixa" onClick={() => estornar(c)}><RotateCcw className="h-4 w-4" /></Button>
                        )}
                        {podeExcluir && <Button size="icon" variant="ghost" title="Excluir" onClick={() => excluir(c)}><Trash2 className="h-4 w-4" /></Button>}
                      </td>
                    </tr>
                  );
                })}
                {visiveis.length === 0 && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Nenhuma conta neste filtro.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <BaixaManual conta={baixando} onClose={() => setBaixando(null)} onFeito={refresh} />
      <Importar tipo={importar} onClose={() => setImportar(null)} contas={lista} ownerUserId={ownerUserId} onFeito={refresh} />
    </div>
  );
}

function BaixaManual({ conta, onClose, onFeito }: { conta: Conta | null; onClose: () => void; onFeito: () => void }) {
  const [data, setData] = useState(hojeISO());
  const [valor, setValor] = useState("");
  const [iniciada, setIniciada] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  if (conta && iniciada !== conta.id) { setIniciada(conta.id); setData(hojeISO()); setValor(saldo(conta).toFixed(2).replace(".", ",")); }
  if (!conta && iniciada) setIniciada(null);

  const salvar = async () => {
    if (!conta) return;
    const v = Number(valor.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(v) || v <= 0) { toast.error("Valor inválido."); return; }
    const recebido = Math.round((Number(conta.valor_recebido) + v) * 100) / 100;
    setSalvando(true);
    const { error } = await db.from("contas_receber").update({
      valor_recebido: recebido, data_recebimento: data, baixa_regra: "manual",
      status: recebido >= Number(conta.valor) - 0.05 ? "recebido" : "parcial",
    }).eq("id", conta.id);
    setSalvando(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Baixa registrada."); onFeito(); onClose();
  };

  return (
    <Dialog open={!!conta} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Baixar recebimento</DialogTitle></DialogHeader>
        {conta && (
          <div className="space-y-3">
            <p className="text-sm"><b>{conta.cliente}</b><br /><span className="text-muted-foreground">Saldo em aberto: {moeda(saldo(conta))}</span></p>
            <div className="space-y-1.5"><Label>Data do recebimento</Label><Input type="date" value={data} onChange={(e) => setData(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>Valor recebido</Label><Input value={valor} onChange={(e) => setValor(e.target.value)} /></div>
            <Button className="w-full" onClick={salvar} disabled={salvando}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar baixa</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const NOMES_FAT: Record<CampoFaturamento, string> = {
  cliente: "Cliente", documento: "CNPJ/CPF", numero: "Nº da nota/fatura", emissao: "Emissão", vencimento: "Vencimento", valor: "Valor",
};
const NOMES_REC: Record<CampoRecebimento, string> = {
  cliente: "Cliente/pagador", documento: "CNPJ/CPF", numero: "Nº do documento", data: "Data do recebimento", valor: "Valor recebido",
};
const OBRIGATORIOS_FAT: CampoFaturamento[] = ["cliente", "valor"];
const OBRIGATORIOS_REC: CampoRecebimento[] = ["valor"];
const competenciaAtual = () => { const d = new Date(); return `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`; };

function Importar({ tipo, onClose, contas, ownerUserId, onFeito }: {
  tipo: "faturamento" | "recebimentos" | null; onClose: () => void; contas: Conta[]; ownerUserId: string | null; onFeito: () => void;
}) {
  const { user } = useAuth();
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [cab, setCab] = useState(0);
  const [mapaF, setMapaF] = useState<Mapa<CampoFaturamento>>({});
  const [mapaR, setMapaR] = useState<Mapa<CampoRecebimento>>({});
  const [competencia, setCompetencia] = useState(competenciaAtual());
  const [vencPadrao, setVencPadrao] = useState("");
  const [ini, setIni] = useState("");
  const [fim, setFim] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [repetir, setRepetir] = useState(false);
  const fat = tipo === "faturamento";

  // O que já foi baixado em importações anteriores (para não somar o mesmo pagamento de novo)
  const anteriores = useQuery({
    queryKey: ["contas_receber", "aplicados", ownerUserId],
    enabled: !!ownerUserId && tipo === "recebimentos",
    queryFn: async () => {
      const out: Aplicado[] = [];
      for (let de = 0; ; de += 1000) {
        const { data, error } = await db.from("contas_receber_importacoes").select("aplicados:resumo->aplicados")
          .eq("user_id", ownerUserId).eq("tipo", "recebimentos").order("id").range(de, de + 999);
        if (error) throw error;
        for (const l of (data ?? []) as { aplicados: Aplicado[] | null }[]) out.push(...(l.aplicados ?? []));
        if (!data || data.length < 1000) return out;
      }
    },
  });

  const fechar = () => { setArquivo(null); setRows([]); setMapaF({}); setMapaR({}); setVencPadrao(""); setIni(""); setFim(""); setRepetir(false); onClose(); };

  const escolher = async (f: File | null) => {
    setArquivo(f); setRows([]);
    if (!f) return;
    try {
      const r = await lerTabela(f);
      const c = acharCabecalho(r);
      setRows(r); setCab(c);
      setMapaF(detectarFaturamento(r[c] ?? []));
      const mr = detectarRecebimento(r[c] ?? []);
      setMapaR(mr);
      if (!fat) {
        const datas = montarRecebimentos(r, c, mr).map((x) => x.data).filter((d): d is string => !!d).sort();
        setIni(datas[0] ?? ""); setFim(datas[datas.length - 1] ?? "");
      }
    } catch (e) {
      toast.error("Não foi possível ler o arquivo", { description: (e as Error).message });
    }
  };

  const colunas = (rows[cab] ?? []).map((h, i) => ({ i, nome: String(h ?? "").trim() || `Coluna ${i + 1}` }));
  const itensF: ItemFaturamento[] = useMemo(() => (fat && rows.length ? montarFaturamento(rows, cab, mapaF, vencPadrao || null) : []), [fat, rows, cab, mapaF, vencPadrao]);
  const itensR: ItemRecebimento[] = useMemo(() => (!fat && rows.length ? montarRecebimentos(rows, cab, mapaR) : []), [fat, rows, cab, mapaR]);
  const { novos, parcelas } = useMemo(() => separarNovos(
    itensF, contas.map((c) => ({ ...c, vencimento: c.data_vencimento, valor: Number(c.valor) })), vencPadrao || null,
  ), [itensF, contas, vencPadrao]);
  const semVencimento = novos.filter((i) => !i.vencimento).length;

  const noPeriodo = itensR.filter((r) => !r.data || ((!ini || r.data >= ini) && (!fim || r.data <= fim)));
  const { novos: aBaixar, repetidos } = separarJaBaixados(
    noPeriodo, repetir ? [] : anteriores.data ?? [], new Set(contas.filter((c) => Number(c.valor_recebido) > 0).map((c) => c.id)),
  );
  const conciliacao = useMemo(() => conciliar(
    contas.filter((c) => c.status !== "recebido").map((c) => ({
      id: c.id, cliente: c.cliente, documento: c.documento, numero: c.numero, vencimento: c.data_vencimento,
      valor: Number(c.valor), valor_recebido: Number(c.valor_recebido),
    })),
    aBaixar,
  ), [contas, aBaixar]);
  const contaPorId = new Map(contas.map((c) => [c.id, c]));
  const baixadasIds = new Set(conciliacao.baixas.map((b) => b.contaId));
  const continuamVencidas = contas.filter((c) => c.status !== "recebido" && !baixadasIds.has(c.id) && c.data_vencimento <= (fim || hojeISO()));

  const gerarContas = async () => {
    if (!ownerUserId) return;
    if (!competencia.match(/^(0[1-9]|1[0-2])\/\d{4}$/)) { toast.error("Competência inválida. Use MM/AAAA."); return; }
    if (semVencimento) { toast.error("Informe o vencimento padrão para as contas sem vencimento."); return; }
    setSalvando(true);
    try {
      const { data: imp, error } = await db.from("contas_receber_importacoes").insert({
        user_id: ownerUserId, tipo: "faturamento", arquivo: arquivo?.name ?? null, competencia,
        linhas: novos.length, total: novos.reduce((s, i) => s + i.valor, 0),
        resumo: { lidas: itensF.length, ja_existiam: itensF.length - novos.length }, criado_por_email: user?.email ?? null,
      }).select("id").single();
      if (error) throw error;
      const registros = novos.map((i) => ({
        user_id: ownerUserId, cliente: i.cliente, documento: i.documento || null, numero: i.numero || null, competencia,
        data_emissao: i.emissao, data_vencimento: i.vencimento, valor: i.valor, importacao_id: imp.id,
      }));
      for (let k = 0; k < registros.length; k += 500) {
        const { error: e2 } = await db.from("contas_receber").insert(registros.slice(k, k + 500));
        if (e2) throw e2;
      }
      toast.success(`${novos.length} conta(s) a receber geradas`, {
        description: itensF.length > novos.length ? `${itensF.length - novos.length} já estavam importadas e foram ignoradas.` : undefined,
      });
      onFeito(); fechar();
    } catch (e) {
      toast.error("Não foi possível importar", { description: (e as Error).message });
    } finally {
      setSalvando(false);
    }
  };

  const darBaixa = async () => {
    if (!ownerUserId || !conciliacao.baixas.length) return;
    setSalvando(true);
    try {
      const total = conciliacao.baixas.reduce((s, b) => s + b.valor, 0);
      const { data: imp, error } = await db.from("contas_receber_importacoes").insert({
        user_id: ownerUserId, tipo: "recebimentos", arquivo: arquivo?.name ?? null, periodo_inicio: ini || null, periodo_fim: fim || null,
        linhas: noPeriodo.length, total, criado_por_email: user?.email ?? null,
        resumo: {
          baixas: conciliacao.baixas.length,
          nao_identificados: conciliacao.naoIdentificados.map((n) => n.item),
          continuam_vencidas: continuamVencidas.length,
          sobras: conciliacao.sobras.map((x) => ({ cliente: x.item.cliente, numero: x.item.numero, valor: x.valor })),
          aplicados: conciliacao.baixas.map((b) => ({ k: chaveRecebimento(aBaixar[b.recebimento]), conta: b.contaId })),
        },
      }).select("id").single();
      if (error) throw error;
      // Soma por conta (um cliente pode pagar em mais de uma linha)
      const porConta = new Map<string, { valor: number; data: string | null; regra: string }>();
      for (const b of conciliacao.baixas) {
        const g = porConta.get(b.contaId) ?? { valor: 0, data: null, regra: b.regra };
        g.valor += b.valor;
        if (b.data && (!g.data || b.data > g.data)) g.data = b.data;
        porConta.set(b.contaId, g);
      }
      const erros: string[] = [];
      const itens = [...porConta.entries()];
      for (let k = 0; k < itens.length; k += 20) {
        await Promise.all(itens.slice(k, k + 20).map(async ([id, b]) => {
          const c = contaPorId.get(id)!;
          const recebido = Math.round((Number(c.valor_recebido) + b.valor) * 100) / 100;
          const { error: e2 } = await db.from("contas_receber").update({
            valor_recebido: recebido, data_recebimento: b.data || fim || hojeISO(), baixa_regra: b.regra,
            status: recebido >= Number(c.valor) - 0.05 ? "recebido" : "parcial", baixa_importacao_id: imp.id,
          }).eq("id", id);
          if (e2) erros.push(`${c.cliente}: ${e2.message}`);
        }));
      }
      if (erros.length) toast.error(`${erros.length} baixa(s) não gravada(s)`, { description: erros.slice(0, 3).join(" · ") });
      toast.success(`Baixa automática: ${porConta.size - erros.length} conta(s) · ${moeda(total)}`, {
        description: continuamVencidas.length ? `${continuamVencidas.length} conta(s) seguem pendentes para cobrança.` : "Nenhuma pendência vencida no período.",
      });
      onFeito(); fechar();
    } catch (e) {
      toast.error("Não foi possível dar baixa", { description: (e as Error).message });
    } finally {
      setSalvando(false);
    }
  };

  const nomes = (fat ? NOMES_FAT : NOMES_REC) as Record<string, string>;
  const mapa = (fat ? mapaF : mapaR) as Record<string, number | undefined>;
  const obrig = (fat ? OBRIGATORIOS_FAT : OBRIGATORIOS_REC) as string[];
  const setCampo = (campo: string, v: string) => {
    const idx = v === "-" ? undefined : Number(v);
    if (fat) setMapaF((m) => ({ ...m, [campo]: idx })); else setMapaR((m) => ({ ...m, [campo]: idx }));
  };
  const faltaObrig = obrig.some((c) => mapa[c] == null) || (!fat && mapa.cliente == null && mapa.documento == null && mapa.numero == null);

  return (
    <Dialog open={!!tipo} onOpenChange={(o) => !o && fechar()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{fat ? "Importar faturamento do mês" : "Importar recebimentos (baixa automática)"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{fat ? "Relatório de faturamento" : "Relatório de recebimentos"} (Excel, CSV ou PDF)</Label>
            <Input type="file" accept=".xls,.xlsx,.csv,.pdf,application/pdf" onChange={(e) => escolher(e.target.files?.[0] ?? null)} />
            <p className="text-xs text-muted-foreground">
              {fat
                ? "Uma linha por cliente/nota, com pelo menos cliente e valor. As colunas são reconhecidas pelo cabeçalho; confira abaixo."
                : "Uma linha por pagamento, com valor e cliente, CNPJ ou nº do documento. A baixa casa pelo nº, pelo CNPJ/CPF + valor ou pelo nome + valor."}
            </p>
          </div>

          {rows.length > 0 && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                {Object.keys(nomes).map((campo) => (
                  <div key={campo} className="space-y-1">
                    <Label className="text-xs">{nomes[campo]}{obrig.includes(campo) ? " *" : ""}</Label>
                    <Select value={mapa[campo] == null ? "-" : String(mapa[campo])} onValueChange={(v) => setCampo(campo, v)}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="-">— não tem —</SelectItem>
                        {colunas.map((c) => <SelectItem key={c.i} value={String(c.i)}>{c.nome}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>

              {fat ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label className="text-xs">Competência (MM/AAAA)</Label><Input value={competencia} onChange={(e) => setCompetencia(e.target.value)} /></div>
                  <div className="space-y-1">
                    <Label className="text-xs">Vencimento padrão {semVencimento ? "*" : "(para linhas sem vencimento)"}</Label>
                    <Input type="date" value={vencPadrao} onChange={(e) => setVencPadrao(e.target.value)} />
                  </div>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label className="text-xs">Período: de</Label><Input type="date" value={ini} onChange={(e) => setIni(e.target.value)} /></div>
                  <div className="space-y-1"><Label className="text-xs">até</Label><Input type="date" value={fim} onChange={(e) => setFim(e.target.value)} /></div>
                </div>
              )}

              {faltaObrig ? (
                <p className="text-sm text-destructive">Indique as colunas obrigatórias (*).</p>
              ) : fat ? (
                <div className="space-y-2 rounded-md border p-3 text-sm">
                  <p><b>{novos.length}</b> conta(s) a gerar · <b>{moeda(novos.reduce((s, i) => s + i.valor, 0))}</b>
                    {itensF.length > novos.length && <span className="text-muted-foreground"> · {itensF.length - novos.length} já importada(s), serão ignoradas</span>}
                  </p>
                  {parcelas > 0 && <p className="text-amber-700">{parcelas} linha(s) têm nº já importado, mas outro vencimento: entram como parcelas. Confira antes de gerar.</p>}
                  <Previa linhas={novos.slice(0, 6).map((i) => [i.cliente, i.numero || "—", dataBR(i.vencimento), moeda(i.valor)])} cab={["Cliente", "Nº", "Vencimento", "Valor"]} />
                  <Button className="w-full" onClick={gerarContas} disabled={salvando || !novos.length}>
                    {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Gerar {novos.length} conta(s) a receber
                  </Button>
                </div>
              ) : (
                <div className="space-y-3 rounded-md border p-3 text-sm">
                  <p>
                    {noPeriodo.length} recebimento(s) no período · <b className="text-emerald-700">{conciliacao.baixas.length} identificado(s)</b>
                    {" "}({moeda(conciliacao.baixas.reduce((s, b) => s + b.valor, 0))})
                    {conciliacao.baixas.some((b) => !b.quitada) && <span className="text-amber-700"> · {conciliacao.baixas.filter((b) => !b.quitada).length} parcial(is)</span>}
                  </p>
                  {anteriores.error && <p className="text-destructive">Não foi possível conferir as importações anteriores. Feche e tente de novo.</p>}
                  {(repetidos.length > 0 || repetir) && (
                    <label className="flex items-start gap-2 rounded bg-muted p-2">
                      <input type="checkbox" className="mt-1" checked={repetir} onChange={(e) => setRepetir(e.target.checked)} />
                      <span>{repetir ? "Baixando também o que já tinha sido importado." : `${repetidos.length} recebimento(s) já baixados em importação anterior foram ignorados.`} Marque só se forem pagamentos novos com os mesmos dados.</span>
                    </label>
                  )}
                  <Previa cab={["Conta", "Venc.", "Recebido", "Como identificou"]} linhas={conciliacao.baixas.slice(0, 8).map((b) => {
                    const c = contaPorId.get(b.contaId)!;
                    return [`${c.cliente}${c.numero ? ` · nº ${c.numero}` : ""}`, dataBR(c.data_vencimento), `${moeda(b.valor)}${b.quitada ? "" : " (parcial)"}`, b.regra];
                  })} />
                  {conciliacao.sobras.length > 0 && (
                    <div>
                      <p className="font-medium text-amber-700">{conciliacao.sobras.length} pagamento(s) maiores que o saldo da conta. A diferença não é baixada (juros, multa ou outra conta?):</p>
                      <Previa cab={["Cliente", "Nº", "Pago", "Sobra"]} linhas={conciliacao.sobras.slice(0, 8).map((x) => [contaPorId.get(x.contaId)!.cliente, x.item.numero || "—", moeda(x.item.valor), moeda(x.valor)])} />
                    </div>
                  )}
                  {conciliacao.naoIdentificados.length > 0 && (
                    <div>
                      <p className="font-medium text-amber-700">{conciliacao.naoIdentificados.length} recebimento(s) sem conta correspondente (confira e baixe manualmente):</p>
                      <Previa cab={["Cliente", "Nº", "Data", "Valor"]} linhas={conciliacao.naoIdentificados.slice(0, 8).map(({ item }) => [item.cliente || item.documento || "—", item.numero || "—", dataBR(item.data), moeda(item.valor)])} />
                    </div>
                  )}
                  <p className={continuamVencidas.length ? "font-medium text-red-700" : "text-muted-foreground"}>
                    <Wallet className="mr-1 inline h-4 w-4" />
                    {continuamVencidas.length
                      ? `Depois da baixa, ${continuamVencidas.length} conta(s) vencidas até ${dataBR(fim || hojeISO())} continuam pendentes (${moeda(continuamVencidas.reduce((s, c) => s + saldo(c), 0))}) e ficam sinalizadas para cobrança.`
                      : "Nenhuma conta vencida fica pendente depois desta baixa."}
                  </p>
                  <Button className="w-full" onClick={darBaixa} disabled={salvando || !anteriores.data || !conciliacao.baixas.length}>
                    {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Dar baixa em {conciliacao.baixas.length} recebimento(s)
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Previa({ cab, linhas }: { cab: string[]; linhas: string[][] }) {
  if (!linhas.length) return null;
  return (
    <div className="overflow-x-auto rounded border">
      <table className="w-full text-xs">
        <thead className="bg-muted text-left"><tr>{cab.map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
        <tbody>{linhas.map((l, i) => <tr key={i} className="border-t">{l.map((v, j) => <td key={j} className="px-2 py-1">{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

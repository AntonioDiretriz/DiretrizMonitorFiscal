import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Building2, ChevronRight, Loader2, Scale, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { db } from "@/lib/dp/db";
import { carregarFechamentos, paginar } from "@/lib/fiscal/dados";
import { mesesPendentes } from "@/lib/fiscal/fechamento";
import { MesesSituacao } from "@/components/fiscal/Fechamento";
import { combinaBusca } from "@/lib/busca";
import { MESES, brl } from "@/lib/fiscal/lucro-presumido";
import { calcularLucroReal, guiasLR } from "@/lib/fiscal/lucro-real";
import { montarMesesLR, type LinhaLR } from "./ApuracaoLREmpresa";

type Empresa = { id: string; razao_social: string; cnpj: string | null; regime_tributario: string | null };

/** Lista as empresas cujo regime no cadastro é Lucro Real. */
export default function ApuracaoLR() {
  const navigate = useNavigate();
  const anoAtual = new Date().getFullYear();
  const [ano, setAno] = useState(anoAtual);
  const [busca, setBusca] = useState("");

  const dados = useQuery({
    queryKey: ["fiscal-lr-ano", ano],
    queryFn: async () => {
      const [empresas, linhas, saldos] = await Promise.all([
        paginar<Empresa>((de) => db.from("empresas").select("id, razao_social, cnpj, regime_tributario").eq("ativa", true).eq("regime_tributario", "real").order("razao_social").order("id").range(de, de + 999)),
        paginar<LinhaLR>((de) => db.from("fiscal_apuracao_lr").select("*").eq("ano", ano).order("id").range(de, de + 999)),
        paginar<{ empresa_id: string; prejuizo_fiscal: number; base_negativa_csll: number }>((de) => db.from("fiscal_apuracao_lr_ano").select("*").eq("ano", ano).order("id").range(de, de + 999)),
      ]);
      return { empresas, linhas, saldos };
    },
  });

  const fechamentos = useQuery({ queryKey: ["fiscal-fechamentos", "lr", ano, "todas"], queryFn: () => carregarFechamentos("lr", ano) });
  const fechadosDe = (id: string) => new Set((fechamentos.data ?? []).filter((f) => f.empresa_id === id).map((f) => f.mes - 1));
  const pendentes = (dados.data?.empresas ?? []).filter((e) => mesesPendentes(ano, fechadosDe(e.id)).length).length;

  const lista = useMemo(() => (dados.data?.empresas ?? [])
    .filter((e) => combinaBusca(busca, e.razao_social, e.cnpj))
    .map((e) => {
      const s = dados.data!.saldos.find((x) => x.empresa_id === e.id);
      const r = calcularLucroReal(montarMesesLR(dados.data!.linhas.filter((l) => l.empresa_id === e.id)), { prejuizo: Number(s?.prejuizo_fiscal ?? 0), baseNegativa: Number(s?.base_negativa_csll ?? 0) });
      return { ...e, r, ultimas: guiasLR(r, ano).filter((g) => g.mes === r.length - 1) };
    }), [dados.data, busca, ano]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Scale className="h-6 w-6 text-primary" />Apuração Lucro Real</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">IRPJ e CSLL por estimativa mensal, com balancete de suspensão ou redução.</p>
        </div>
        <Select value={String(ano)} onValueChange={(v) => setAno(Number(v))}>
          <SelectTrigger className="w-28" aria-label="Ano"><SelectValue /></SelectTrigger>
          <SelectContent>{Array.from({ length: 6 }, (_, i) => anoAtual - 3 + i).map((a) => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder="Buscar empresa ou CNPJ" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>

      {!fechamentos.isLoading && pendentes > 0 && <p role="status" className="rounded-lg bg-red-600 px-4 py-3 text-sm text-white"><b>{pendentes} de {dados.data?.empresas.length} empresas</b> têm mês de {ano} sem encerrar. Os meses em vermelho são os que faltam.</p>}

      {dados.isLoading || fechamentos.isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : dados.error || fechamentos.error ? (
        <p className="text-sm text-destructive">Não foi possível carregar. Verifique se a migração do Lucro Real foi aplicada.</p>
      ) : lista.length === 0 ? (
        <Card><CardContent className="p-12 text-center text-sm text-muted-foreground">
          {busca ? "Nenhuma empresa encontrada." : "Nenhuma empresa no Lucro Real. Defina o regime em Configuração → Empresas e ela aparece aqui."}
        </CardContent></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {lista.map((e) => {
            const ult = e.r[e.r.length - 1];
            const fechados = fechadosDe(e.id), faltam = mesesPendentes(ano, fechados).length;
            const total = e.ultimas.reduce((s, g) => s + g.valor, 0);
            return (
              <button key={e.id} type="button" onClick={() => navigate(`/fiscal/apuracao-lr/${e.id}/${ano}`)}
                className={"flex items-center gap-4 rounded-lg border bg-card p-4 text-left transition hover:border-primary " + (faltam ? "border-red-600" : "border-emerald-600")}>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Building2 className="h-5 w-5" /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{e.razao_social}</p>
                  <p className="text-xs text-muted-foreground">CNPJ {e.cnpj || "—"}</p>
                  {ult ? <p className="mt-1 text-sm">{MESES[e.r.length - 1]}/{ano}: <b>{brl(total)}</b> a recolher · lucro acumulado {brl(ult.lucroAcumulado)}</p>
                    : <p className="mt-1 text-sm text-muted-foreground">Sem lançamentos em {ano}</p>}
                  <span className="mt-2 block"><MesesSituacao ano={ano} fechados={fechados} /></span>
                  <p className={"mt-1 text-xs font-medium " + (faltam ? "text-red-600" : "text-emerald-600")}>{faltam ? `${faltam} ${faltam === 1 ? "mês" : "meses"} sem encerrar` : "Em dia"}</p>
                </div>
                {ult && total === 0 && <Badge variant="outline">Suspenso</Badge>}
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

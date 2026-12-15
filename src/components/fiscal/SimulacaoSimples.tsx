import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CelulaNumero, Painel } from "@/components/fiscal/ApuracaoUI";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { montarExtras, montarMeses, type LinhaReceitaTipo } from "@/lib/fiscal/dados";
import { CAMPOS_ENTRADA, MESES, RECEITAS_FIXAS, brl, num, type ConfigLP, type MesEntrada, type ReceitasTipo, type TipoReceita } from "@/lib/fiscal/lucro-presumido";
import { PREMISSAS_PADRAO, anexoDe, ehMercadoria, temMonofasico, temST, simular, simularProLaboreMaior, type AnexoEscolhido, type Premissas } from "@/lib/fiscal/simples-nacional";

const ANEXOS_TXT: [AnexoEscolhido, string][] = [
  ["I", "Anexo I · Comércio"], ["II", "Anexo II · Indústria"], ["III", "Anexo III · Serviços"], ["IV", "Anexo IV · Serviços (INSS por fora)"], ["V", "Anexo V · Serviços"], ["fatorR", "III ou V, pelo Fator R"],
];
const pct = (v: number) => (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%";

/** Compara o que a empresa paga no Presumido com o que pagaria no Simples, com os lançamentos do ano. */
export function SimulacaoSimples({ empresaId, ano, meses, extras, iss, tipos, cfg }: {
  empresaId: string; ano: number; meses: MesEntrada[]; extras: ReceitasTipo[]; iss: number; tipos: TipoReceita[]; cfg: ConfigLP;
}) {
  const qc = useQueryClient();
  const { ownerUserId } = useAuth();
  const base = useQuery({
    queryKey: ["fiscal-simulacao", empresaId, ano],
    queryFn: async () => {
      const [c, lp, rt] = await Promise.all([
        db.from("fiscal_config_lp").select("simulacao").eq("empresa_id", empresaId).maybeSingle(),
        db.from("fiscal_apuracao_lp").select("*").eq("empresa_id", empresaId).eq("ano", ano - 1),
        db.from("fiscal_receitas_tipo").select("empresa_id, ano, mes, tipo_id, valor").eq("empresa_id", empresaId).eq("ano", ano - 1),
      ]);
      for (const x of [c, lp, rt]) if (x.error) throw x.error;
      return { premissas: { ...PREMISSAS_PADRAO, ...(c.data?.simulacao ?? {}) } as Premissas, anterior: { meses: montarMeses(lp.data ?? []), extras: montarExtras((rt.data ?? []) as LinhaReceitaTipo[]) } };
    },
    refetchOnWindowFocus: false,
  });
  const [pr, setPr] = useState<Premissas>(PREMISSAS_PADRAO);
  useEffect(() => { if (base.data) setPr(base.data.premissas); }, [base.data]);
  const mudar = async (m: Partial<Premissas>) => {
    const novo = { ...pr, ...m };
    setPr(novo);
    const { error } = await db.from("fiscal_config_lp").upsert({
      escritorio_id: ownerUserId, empresa_id: empresaId, majora_irpj: cfg.majoraIrpj !== false, majora_csll: !!cfg.majoraCsll, simulacao: novo, updated_at: new Date().toISOString(),
    }, { onConflict: "empresa_id" });
    if (error) toast.error("As premissas não foram salvas", { description: error.message });
    else qc.setQueryData(["fiscal-simulacao", empresaId, ano], (d: typeof base.data) => d && { ...d, premissas: novo });
  };
  const { s, maior } = useMemo(() => {
    const entrada = { ano, atual: { meses, extras }, anterior: base.data?.anterior ?? null, iss, tipos, cfg, premissas: pr };
    const s = simular(entrada);
    return { s, maior: simularProLaboreMaior(entrada, s) };
  }, [ano, meses, extras, base.data, iss, tipos, cfg, pr]);

  if (base.isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (base.error) return <p className="text-sm text-destructive">Não foi possível carregar a simulação.</p>;
  if (!s.receita) return <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">Lance as receitas do ano em Lançamentos para simular.</CardContent></Card>;

  const usadas = [...RECEITAS_FIXAS.filter((k) => k !== "rec_aplicacoes" && meses.some((m) => m[k])).map((k) => ({ id: k as string, nome: CAMPOS_ENTRADA.find((c) => c.key === k)!.label as string })),
    ...tipos.filter((t) => !(t.presuncao_irpj >= 1 && t.presuncao_csll >= 1) && extras.some((e) => e[t.id])).map((t) => ({ id: t.id, nome: t.nome }))];
  const dif = s.presumido.total - s.simples.total;
  const simplesMelhor = !s.impedimento && dif > 0;
  const fatorR = s.meses.filter((m) => m.fatorR !== null);
  const ultimoR = fatorR[fatorR.length - 1]?.fatorR ?? null;
  const entrada = (rotulo: string, valor: number, on: (v: number) => void, ajuda?: string) => (
    <div className="space-y-1.5"><p className="text-sm font-medium">{rotulo}</p>
      <div className="rounded-md border"><CelulaNumero rotulo={rotulo} valor={valor} onChange={(v) => on(Math.max(0, v ?? 0))} /></div>
      {ajuda && <p className="text-xs text-muted-foreground">{ajuda}</p>}</div>
  );
  const linhas: [string, number, number][] = [
    ["Impostos federais e ISS / DAS", s.presumido.impostos, s.simples.das],
    ["INSS patronal fora da guia", s.presumido.encargos, s.simples.cpp],
    ["ICMS (e ISS, no Simples) fora da guia", s.presumido.icms, s.simples.issIcmsFora],
    ["INSS e IR do sócio (sobre o pró-labore)", s.socio.total, s.socio.total],
    ["Total", s.presumido.total, s.simples.total],
  ];
  return (
    <div className="space-y-4">
      <Card className={s.impedimento ? "border-red-600" : "border-emerald-600"}>
        <CardContent className="space-y-1 p-5">
          <p className="text-sm text-muted-foreground">Resultado com {s.mesesComReceita} {s.mesesComReceita === 1 ? "mês lançado" : "meses lançados"} de {ano}</p>
          <p className="text-2xl font-semibold">{s.impedimento ? "Não pode optar pelo Simples" : simplesMelhor ? "Simples Nacional sai mais barato" : "Lucro Presumido sai mais barato"}</p>
          <p className="text-sm">{s.impedimento ?? <>Diferença de <b>{brl(Math.abs(dif))}</b> no período ({pct(Math.abs(dif) / s.receita)} da receita).</>}</p>
          {pr.folhaMensal + pr.proLabore === 0 && <p className="flex items-center gap-2 pt-1 text-sm font-medium text-red-600"><AlertTriangle className="h-4 w-4 shrink-0" />A folha e o pró-labore estão zerados. Sem eles, o resultado pode estar errado: informe abaixo.</p>}
          {pr.icmsPct === 0 && s.receitaComIcms > 0 && <p className="flex items-center gap-2 text-sm font-medium text-red-600"><AlertTriangle className="h-4 w-4 shrink-0" />A empresa vende mercadorias sem ST e o ICMS está zerado. No Simples ele já está na guia: informe abaixo ou marque ST na receita.</p>}
        </CardContent>
      </Card>

      {maior && (
        <Card><CardContent className="space-y-1 p-5 text-sm">
          <p className="font-semibold">{maior.ganho > 0 ? `Aumentar o pró-labore economiza ${brl(maior.ganho)} no Simples` : "Aumentar o pró-labore para chegar ao Anexo III não compensa"}</p>
          <p>Para o Fator R chegar a 28% em todos os meses, o pró-labore precisa ir de {brl(pr.proLabore)} para <b>{brl(maior.proLabore)}</b> por mês. O DAS cai {brl(s.simples.das - maior.simulacao.simples.das)} e o sócio paga {brl(maior.simulacao.socio.total - s.socio.total)} a mais de INSS e IR no período.
            {maior.ganho > 0 && <> O Simples ficaria em {brl(maior.simulacao.simples.total)}, contra {brl(s.presumido.total)} do Presumido atual.</>}</p>
        </CardContent></Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Painel titulo="Premissas">
          <div className="grid gap-4 sm:grid-cols-2">
            {entrada("Folha dos empregados por mês (R$)", pr.folhaMensal, (v) => mudar({ folhaMensal: v }), "Salários e FGTS, sem o pró-labore.")}
            {entrada("INSS patronal no Presumido (%)", pr.encargosPct, (v) => mudar({ encargosPct: v }), "Sobre os empregados: 20% + RAT + terceiros.")}
            {entrada("ICMS no Presumido (%)", pr.icmsPct, (v) => mudar({ icmsPct: v }), "Média paga sobre a venda de mercadorias.")}
            {s.origemRbt12 === "lancamentos"
              ? <div className="space-y-1.5"><p className="text-sm font-medium">Receita dos 12 meses anteriores</p><p className="text-xs text-muted-foreground">Calculada com os lançamentos de {ano - 1}.</p></div>
              : entrada(`Receita total de ${ano - 1} (R$)`, pr.rbt12Anterior ?? 0, (v) => mudar({ rbt12Anterior: v || null }), "Deixe vazio se a empresa começou neste ano.")}
          </div>
          <div className="mt-5 space-y-4 border-t pt-4">
            <p className="text-sm font-semibold">Sócios</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {entrada("Pró-labore por mês, de todos (R$)", pr.proLabore, (v) => mudar({ proLabore: v }), "No Presumido, a empresa paga 20% de INSS sobre ele.")}
              {entrada("Quantos sócios recebem", pr.socios, (v) => mudar({ socios: Math.max(1, Math.round(v)) }), "Para calcular o INSS e o IR de cada um.")}
              {entrada("Receita anual das outras empresas dos sócios (R$)", pr.receitaOutrasEmpresas, (v) => mudar({ receitaOutrasEmpresas: v }), "Conta no limite do Simples se a outra empresa é do Simples ou o sócio tem mais de 10% dela.")}
              <label className="flex items-center gap-2 self-center text-sm"><Switch checked={pr.socioImpeditivo} onCheckedChange={(v) => mudar({ socioImpeditivo: v })} />Há sócio pessoa jurídica ou que mora no exterior</label>
            </div>
          </div>
          <div className="mt-5 space-y-3 border-t pt-4">
            {usadas.map((u) => (
              <div key={u.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-sm">{u.nome}</Label>
                  <Select value={anexoDe(pr, u.id)} onValueChange={(v) => mudar({ anexos: { ...pr.anexos, [u.id]: v as AnexoEscolhido } })}>
                    <SelectTrigger className="w-64" aria-label={`Anexo de ${u.nome}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{ANEXOS_TXT.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {ehMercadoria(pr, u.id) && (
                  <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-md bg-muted/50 px-3 py-2">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={temST(pr, u.id)} onCheckedChange={(v) => mudar({ st: { ...pr.st, [u.id]: v } })} aria-label={`ICMS por substituição tributária em ${u.nome}`} />
                      ICMS por substituição tributária (ST)
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={temMonofasico(pr, u.id, s.semPisCofins[u.id])}onCheckedChange={(v) => mudar({ monofasico: { ...pr.monofasico, [u.id]: v } })} aria-label={`PIS/COFINS monofásico em ${u.nome}`} />
                      PIS/COFINS monofásico
                    </label>
                  </div>
                )}
              </div>
            ))}
            {usadas.some((u) => ehMercadoria(pr, u.id)) && <p className="text-xs text-muted-foreground">Marcado, o imposto sai do DAS. Com ST, o ICMS também sai da conta do Presumido, porque já foi recolhido antes.</p>}
            {ultimoR !== null && <p className="text-xs text-muted-foreground">Fator R no último mês: {pct(ultimoR)}, que leva ao Anexo {ultimoR >= 0.28 ? "III" : "V"} (o corte é 28%).</p>}
          </div>
        </Painel>
        <Painel titulo="Comparação no período">
          <table className="w-full text-sm">
            <thead><tr className="text-muted-foreground"><th className="py-2 text-left font-medium" /><th className="py-2 text-right font-medium">Presumido</th><th className="py-2 text-right font-medium">Simples</th></tr></thead>
            <tbody>{linhas.map(([l, a, b], i) => <tr key={l} className={"border-t " + (i === linhas.length - 1 ? "font-semibold" : "")}><td className="py-2">{l}</td><td className="py-2 text-right tabular-nums">{num(a)}</td><td className="py-2 text-right tabular-nums">{num(b)}</td></tr>)}
              <tr className="border-t"><td className="py-2">Carga sobre a receita</td><td className="py-2 text-right tabular-nums">{pct(s.presumido.total / s.receita)}</td><td className="py-2 text-right tabular-nums">{pct(s.simples.total / s.receita)}</td></tr></tbody>
          </table>
          <div className="mt-4"><ResponsiveContainer width="100%" height={220}>
            <BarChart data={s.trimestres.map((t, i) => ({ tri: `${i + 1}º tri`, Presumido: t.presumido, Simples: t.simples }))}>
              <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="tri" fontSize={12} /><YAxis fontSize={11} tickFormatter={(v: number) => `${Math.round(v / 1000)}k`} />
              <Tooltip formatter={(v: number) => brl(v)} /><Legend /><Bar dataKey="Presumido" fill="#3B82F6" /><Bar dataKey="Simples" fill="#10B981" />
            </BarChart>
          </ResponsiveContainer></div>
        </Painel>
      </div>

      <Card className="overflow-hidden"><div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-[#10143D] text-white"><tr>{["Mês", "Receita", "Receita 12 meses", "Alíquota efetiva", "DAS"].map((t, i) => <th key={t} className={"px-3 py-2 font-medium " + (i ? "text-right" : "text-left")}>{t}</th>)}</tr></thead>
          <tbody>{s.meses.map((m) => <tr key={m.mes} className="border-t"><td className="px-3 py-1.5">{MESES[m.mes]}</td><td className="px-3 py-1.5 text-right tabular-nums">{num(m.receita)}</td><td className="px-3 py-1.5 text-right tabular-nums">{num(m.rbt12)}</td><td className="px-3 py-1.5 text-right tabular-nums">{pct(m.aliquota)}</td><td className="px-3 py-1.5 text-right tabular-nums">{num(m.das)}</td></tr>)}</tbody>
        </table>
      </div></Card>
      <p className="text-xs text-muted-foreground">Estimativa para apoiar a decisão. Não verifica atividades proibidas no Simples. ICMS-ST e PIS/COFINS monofásico valem para a receita inteira em que forem marcados. O IR do sócio usa a tabela de 2026, sem dependentes, e a distribuição de lucros não entra na conta. Aplicações financeiras ficam de fora dos dois lados, e retenções não são descontadas.</p>
    </div>
  );
}

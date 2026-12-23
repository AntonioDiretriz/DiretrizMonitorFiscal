import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExportButton } from "@/components/ExportButton";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { paginar } from "@/lib/fiscal/dados";
import { resumirFinanceiro, type Pagar, type Receber } from "@/lib/paineis";
import { BarrasMensais, Carregando, Erro, Indicador, LinhaBarra, Quadro, Vazio, csv, moeda, numero, useCores } from "./comum";

const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function PainelFinanceiro({ ano }: { ano: number }) {
  const { ownerUserId, temModulo } = useAuth();
  const cor = useCores();
  const verReceber = temModulo("financeiro:contas-receber"), verPagar = temModulo("financeiro:contas-pagar");
  const q = useQuery({
    queryKey: ["painel-financeiro", ownerUserId, verReceber, verPagar],
    enabled: !!ownerUserId,
    queryFn: async () => {
      const [receber, pagar] = await Promise.all([
        verReceber ? paginar<Receber>((de) => db.from("contas_receber")
          .select("cliente, documento, competencia, data_vencimento, valor, valor_recebido, data_recebimento, status")
          .eq("user_id", ownerUserId).order("id").range(de, de + 999)) : [],
        verPagar ? paginar<Pagar>((de) => db.from("contas_pagar").select("data_vencimento, data_pagamento, valor, status")
          .eq("user_id", ownerUserId).order("id").range(de, de + 999)) : [],
      ]);
      return { receber, pagar };
    },
  });
  const r = useMemo(() => q.data && resumirFinanceiro(q.data.receber, q.data.pagar, ano, hojeISO()), [q.data, ano]);

  if (q.error) return <Erro erro={q.error} />;
  if (!r || !q.data) return <Carregando />;
  if (!q.data.receber.length && !q.data.pagar.length) {
    return <Vazio>Ainda não há contas a pagar nem a receber. Comece importando o faturamento em Financeiro → Contas a Receber.</Vazio>;
  }
  const maiorAtraso = Math.max(1, ...r.atraso.map((a) => a.valor));
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {verReceber && <>
          <Indicador titulo={`Faturado em ${ano}`} valor={moeda(r.faturado)} detalhe={r.faturado ? `${numero((r.recebido / r.faturado) * 100, 1)}% já recebido` : undefined} />
          <Indicador titulo="A receber, ainda no prazo" valor={moeda(r.aVencer)} />
          <Indicador titulo="Vencido sem receber" valor={moeda(r.vencido)} detalhe={`${r.devedores.length} cliente(s) para cobrar`} />
        </>}
        {verPagar && <Indicador titulo="Contas a pagar em aberto" valor={moeda(r.aPagar)} detalhe={r.pagarVencido ? `${moeda(r.pagarVencido)} já vencido` : "Nada vencido"} />}
      </div>
      {verReceber && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Indicador titulo={`Adimplência em ${ano}`} valor={r.adimplencia == null ? "—" : `${numero(r.adimplencia, 1)}%`}
            detalhe={r.adimplencia == null ? "Nenhuma conta do ano venceu ainda" : `Pago das contas já vencidas · ${r.contasPagas} de ${r.contasVencidas} contas`} />
          <Indicador titulo={`Inadimplência em ${ano}`} valor={r.inadimplencia == null ? "—" : `${numero(r.inadimplencia, 1)}%`}
            detalhe={r.inadimplencia == null ? "Nenhuma conta do ano venceu ainda" : `${moeda(r.emAtrasoAno)} vencido sem pagar`} />
          <Indicador titulo="Ticket médio" valor={r.ticketMedio == null ? "—" : moeda(r.ticketMedio)}
            detalhe={r.ticketMedio == null ? `Nada faturado em ${ano}` : `Por cliente por mês · ${r.clientesAno} cliente(s) em ${ano}`} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {verReceber && (
          <Quadro titulo="Faturado x recebido" sub="Quanto do faturamento de cada mês já foi pago">
            <BarrasMensais dados={r.meses.map((m) => ({ mes: m.mes, a: m.faturado, b: m.recebidoDoMes }))}
              series={[{ nome: "Faturado", cor: cor.neutro }, { nome: "Recebido", cor: cor.azul }]} />
          </Quadro>
        )}
        {verReceber && verPagar && (
          <Quadro titulo="Entradas x saídas" sub="Pela data do último recebimento de cada conta e do pagamento">
            <BarrasMensais dados={r.meses.map((m) => ({ mes: m.mes, a: m.entrou, b: m.saiu }))}
              series={[{ nome: "Entradas", cor: cor.azul }, { nome: "Saídas", cor: cor.vermelho }]} />
          </Quadro>
        )}
      </div>
      {verReceber && (
        <div className="grid items-start gap-4 lg:grid-cols-3">
          <Quadro titulo="Tempo de atraso" sub="Saldo vencido até hoje, de todos os anos">
            <ul className="space-y-3 text-sm">
              {r.atraso.map((a) => <LinhaBarra key={a.faixa} nome={`${a.faixa} (${a.contas})`} valor={moeda(a.valor)} parte={a.valor / maiorAtraso} cor={cor.vermelho} />)}
            </ul>
          </Quadro>
          <div className="lg:col-span-2">
            <Quadro titulo="Quem está devendo" acao={r.devedores.length ? (
              <ExportButton data={r.devedores} filename="clientes_em_atraso" title="Clientes em atraso" columns={[
                { header: "Cliente", value: (d) => d.cliente, width: 3 }, { header: "Contas", value: (d) => d.contas },
                { header: "Maior atraso (dias)", value: (d) => d.dias }, { header: "Valor", value: (d) => csv(d.valor) },
              ]} />) : undefined}>
              {!r.devedores.length ? <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma conta vencida.</p> : (
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                      <tr><th className="py-2">Cliente</th><th className="text-right">Contas</th><th className="text-right">Maior atraso</th><th className="text-right">Valor</th></tr>
                    </thead>
                    <tbody>{r.devedores.map((d, i) => (
                      <tr key={i} className="border-t">
                        <td className="py-2 pr-2">{d.cliente}</td><td className="text-right tabular-nums">{d.contas}</td>
                        <td className="text-right tabular-nums">{d.dias} dias</td><td className="text-right tabular-nums">{moeda(d.valor)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </Quadro>
          </div>
        </div>
      )}
    </div>
  );
}

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExportButton } from "@/components/ExportButton";
import { db } from "@/lib/dp/db";
import { carregarTipos, paginar, type LinhaReceitaTipo } from "@/lib/fiscal/dados";
import { resumirFaturamento, type ReceitaMes } from "@/lib/paineis";
import { BarrasMensais, Carregando, Erro, Indicador, LinhaBarra, Quadro, Vazio, csv, moeda, pct, useCores } from "./comum";

// Aplicações financeiras ficam de fora: são rendimento, não faturamento
const CAMPOS = { rec_mercadorias: "Mercadorias", rec_monofasico: "Mercadorias monofásicas", rec_servicos: "Serviços", rec_exterior: "Exterior" } as const;
type Campo = keyof typeof CAMPOS;
type LinhaLP = { empresa_id: string; ano: number; mes: number } & Record<Campo, number | null>;

export function PainelFaturamento({ ano }: { ano: number }) {
  const cor = useCores();
  const q = useQuery({
    queryKey: ["painel-faturamento", ano],
    queryFn: async () => {
      const anos = [ano, ano - 1];
      const [empresas, linhas, extras, tipos] = await Promise.all([
        paginar<{ id: string; razao_social: string }>((de) => db.from("empresas").select("id, razao_social").order("id").range(de, de + 999)),
        paginar<LinhaLP>((de) => db.from("fiscal_apuracao_lp").select("empresa_id, ano, mes, rec_mercadorias, rec_monofasico, rec_servicos, rec_exterior")
          .in("ano", anos).order("id").range(de, de + 999)),
        paginar<LinhaReceitaTipo>((de) => db.from("fiscal_receitas_tipo").select("empresa_id, ano, mes, tipo_id, valor").in("ano", anos).order("id").range(de, de + 999)),
        carregarTipos(),
      ]);
      const nome = new Map(tipos.map((t) => [t.id, t.nome]));
      const receitas: ReceitaMes[] = [
        ...linhas.flatMap((l) => (Object.keys(CAMPOS) as Campo[]).map((c) => ({ empresa_id: l.empresa_id, ano: l.ano, mes: l.mes, tipo: CAMPOS[c], valor: Number(l[c]) || 0 }))),
        ...extras.map((l) => ({ empresa_id: l.empresa_id, ano: l.ano, mes: l.mes, tipo: nome.get(l.tipo_id) ?? "Outras", valor: Number(l.valor) || 0 })),
      ];
      return { empresas, receitas };
    },
  });
  const r = useMemo(() => q.data && resumirFaturamento(q.data.receitas, ano, q.data.empresas), [q.data, ano]);

  if (q.error) return <Erro erro={q.error} />;
  if (!r) return <Carregando />;
  if (!r.linhas.length) return <Vazio>Nenhuma receita lançada em {ano}. Os valores vêm da Apuração do Lucro Presumido.</Vazio>;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Indicador titulo={`Faturamento de ${ano}`} valor={moeda(r.total)} detalhe="Receitas lançadas na apuração, sem aplicações financeiras" />
        <Indicador titulo={`Variação sobre ${ano - 1}`} valor={pct(r.variacao)} detalhe="Mesmos meses, só empresas com dados nos dois anos" />
        <Indicador titulo="Empresas com faturamento" valor={String(r.linhas.length)} detalhe={`Maior: ${r.linhas[0].nome}`} />
      </div>
      <Quadro titulo="Faturamento por mês" sub="Soma de todas as empresas">
        <BarrasMensais dados={r.mensal.map((m) => ({ mes: m.mes, a: m.anterior, b: m.atual }))}
          series={[{ nome: String(ano - 1), cor: cor.neutro }, { nome: String(ano), cor: cor.azul }]} />
      </Quadro>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Quadro titulo="Por empresa" sub={`${ano - 1} considera só os meses já lançados em ${ano}`} acao={
            <ExportButton data={r.linhas} filename={`faturamento_${ano}`} title={`Faturamento por empresa ${ano}`} columns={[
              { header: "Empresa", value: (l) => l.nome, width: 3 }, { header: String(ano), value: (l) => csv(l.atual) },
              { header: `${ano - 1} (mesmos meses)`, value: (l) => csv(l.anterior) }, { header: "Variação", value: (l) => pct(l.variacao) },
            ]} />}>
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                  <tr><th className="py-2">Empresa</th><th className="text-right">{ano}</th><th className="text-right">{ano - 1}</th><th className="text-right">Variação</th></tr>
                </thead>
                <tbody>{r.linhas.map((l) => (
                  <tr key={l.id} className="border-t">
                    <td className="py-2 pr-2">{l.nome}</td><td className="text-right tabular-nums">{moeda(l.atual)}</td>
                    <td className="text-right tabular-nums text-muted-foreground">{l.anterior ? moeda(l.anterior) : "—"}</td>
                    <td className="text-right tabular-nums">{pct(l.variacao)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Quadro>
        </div>
        <Quadro titulo="Por tipo de receita" sub={String(ano)}>
          <ul className="space-y-3 text-sm">
            {r.tipos.map((t) => <LinhaBarra key={t.tipo} nome={t.tipo} valor={moeda(t.valor)} parte={r.total ? t.valor / r.total : 0} cor={cor.azul} />)}
          </ul>
        </Quadro>
      </div>
    </div>
  );
}

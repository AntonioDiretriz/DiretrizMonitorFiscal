import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Search } from "lucide-react";
import { ExportButton } from "@/components/ExportButton";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { db } from "@/lib/dp/db";
import { paginar } from "@/lib/fiscal/dados";
import { agruparNcm, type Comparar, type LinhaNcm } from "@/lib/paineis";
import { Carregando, Erro, Indicador, LinhaBarra, Quadro, Vazio, csv, moeda, numero, pct, useCores } from "./comum";

type Resposta = { linhas: LinhaNcm[]; notas: number; sem_itens: number };
const POR: Record<Comparar, string> = { uf: "Estado de origem", fornecedor: "Fornecedor", origem: "Nacional ou importado" };
const MAX_LISTA = 200;

export function PainelNcm({ ano }: { ano: number }) {
  const cor = useCores();
  const [empresa, setEmpresa] = useState("todas");
  const [mes, setMes] = useState("0");
  const [por, setPor] = useState<Comparar>("uf");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  const empresas = useQuery({
    queryKey: ["painel-ncm-empresas"],
    queryFn: () => paginar<{ id: string; razao_social: string }>((de) => db.from("empresas").select("id, razao_social").order("razao_social").order("id").range(de, de + 999)),
  });
  const q = useQuery({
    queryKey: ["painel-ncm", ano, mes, empresa],
    queryFn: async () => {
      const m = Number(mes), mm = String(m).padStart(2, "0");
      const { data, error } = await db.rpc("painel_ncm", {
        _de: m ? `${ano}-${mm}-01` : `${ano}-01-01`,
        _ate: m ? `${ano}-${mm}-${String(new Date(ano, m, 0).getDate()).padStart(2, "0")}` : `${ano}-12-31`,
        _empresa: empresa === "todas" ? null : empresa,
      });
      if (error) throw error;
      return data as Resposta;
    },
  });
  const grupos = useMemo(() => agruparNcm(q.data?.linhas ?? [], por), [q.data, por]);
  const t = busca.trim().toLowerCase();
  const filtrados = grupos.filter((g) => !t || g.ncm.includes(t.replace(/\./g, "")) || g.descricao.toLowerCase().includes(t));
  const sel = filtrados.find((g) => g.chave === aberto) ?? filtrados.find((g) => g.origens.length > 1) ?? filtrados[0];
  const maior = sel ? Math.max(...sel.origens.map((o) => o.unitario)) : 0;
  const comparaveis = new Set(grupos.filter((g) => g.origens.length > 1).map((g) => g.ncm)).size;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Select value={empresa} onValueChange={setEmpresa}>
          <SelectTrigger className="w-64" aria-label="Empresa"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Todas as empresas</SelectItem>
            {(empresas.data ?? []).map((e) => <SelectItem key={e.id} value={e.id}>{e.razao_social}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={mes} onValueChange={setMes}>
          <SelectTrigger className="w-36" aria-label="Mês"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="0">Ano todo</SelectItem>
            {Array.from({ length: 12 }, (_, i) => <SelectItem key={i} value={String(i + 1)}>{String(i + 1).padStart(2, "0")}/{ano}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={por} onValueChange={(v) => setPor(v as Comparar)}>
          <SelectTrigger className="w-72" aria-label="Comparar por"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(POR) as Comparar[]).map((p) => <SelectItem key={p} value={p}>Comparar por {POR[p].toLowerCase()}</SelectItem>)}</SelectContent>
        </Select>
        <div className="relative">
          <Search className="absolute left-2.5 top-3 h-4 w-4 text-muted-foreground" />
          <Input className="w-56 pl-8" placeholder="NCM ou produto" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
      </div>
      {!!q.data?.sem_itens && (
        <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {q.data.sem_itens} de {q.data.notas} nota(s) de compra foram enviadas antes deste painel existir e estão sem os produtos. Envie os mesmos XMLs de novo no Confronto XML: eles são atualizados, sem duplicar.
        </p>
      )}
      {q.error ? <Erro erro={q.error} /> : !q.data ? <Carregando /> : !grupos.length ? (
        <Vazio>Nenhum produto comprado neste período. Os dados vêm dos XMLs enviados no Confronto XML.</Vazio>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Indicador titulo="Compras no período" valor={moeda(grupos.reduce((s, g) => s + g.custo, 0))} detalhe={`${q.data.notas} nota(s) de compra`} />
            <Indicador titulo="NCMs comprados" valor={String(new Set(grupos.map((g) => g.ncm)).size)} />
            <Indicador titulo="NCMs com mais de uma origem" valor={String(comparaveis)} detalhe={`Por ${POR[por].toLowerCase()}`} />
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3">
              <Quadro titulo="Custo por NCM" sub="Clique em um NCM para comparar as origens" acao={
                <ExportButton data={filtrados.flatMap((g) => g.origens.map((o) => ({ g, o })))} filename={`ncm_custo_por_origem_${ano}`} title="Custo por NCM e origem" columns={[
                  { header: "NCM", value: ({ g }) => g.ncm }, { header: "Exemplo de produto", value: ({ g }) => g.descricao, width: 3 }, { header: "Un.", value: ({ g }) => g.un },
                  { header: POR[por], value: ({ o }) => o.nome, width: 2 }, { header: "Quantidade", value: ({ o }) => numero(o.qtd) }, { header: "Custo total", value: ({ o }) => csv(o.custo) },
                  { header: "Custo médio", value: ({ o }) => csv(o.unitario) }, { header: "Acima do menor", value: ({ o }) => pct(o.acima) },
                ]} />}>
                <div className="max-h-[32rem] overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                      <tr><th className="py-2">NCM</th><th>Un.</th><th className="text-right">Custo total</th><th className="text-right">Custo médio</th><th className="text-right">Origens</th><th className="text-right">Diferença</th></tr>
                    </thead>
                    <tbody>{filtrados.slice(0, MAX_LISTA).map((g) => (
                      <tr key={g.chave} onClick={() => setAberto(g.chave)} className={`cursor-pointer border-t hover:bg-muted/50 ${sel?.chave === g.chave ? "bg-muted" : ""}`}>
                        <td className="py-2 pr-2">
                          <button type="button" className="text-left font-medium">{g.ncm}</button>
                          <p className="max-w-52 truncate text-xs text-muted-foreground" title={g.descricao}>{g.descricao}</p>
                        </td>
                        <td>{g.un}</td><td className="text-right tabular-nums">{moeda(g.custo)}</td><td className="text-right tabular-nums">{moeda(g.unitario)}</td>
                        <td className="text-right tabular-nums">{g.origens.length}</td><td className="text-right tabular-nums">{g.origens.length > 1 ? pct(g.diferenca) : "—"}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                  {filtrados.length > MAX_LISTA && <p className="py-2 text-center text-xs text-muted-foreground">Mostrando os {MAX_LISTA} maiores de {filtrados.length}. Use a busca ou exporte para ver todos.</p>}
                </div>
              </Quadro>
            </div>
            {sel && (
              <div className="lg:col-span-2">
                <Quadro titulo={`NCM ${sel.ncm}: custo médio por ${sel.un || "unidade"}`} sub={`${POR[por]}, do menor para o maior custo`}>
                  <ul className={`space-y-3 text-sm ${sel.origens.length > 6 ? "max-h-[28rem] overflow-auto pr-2" : ""}`}>{sel.origens.map((o, i) => (
                    <LinhaBarra key={i} nome={<span title={o.nome}>{o.nome}</span>} valor={moeda(o.unitario)} parte={maior ? o.unitario / maior : 0} cor={cor.azul}>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {sel.origens.length === 1 ? "Única origem" : o.acima > 0.0005 ? `${pct(o.acima)} sobre o menor` : "Menor custo"} · {numero(o.qtd)} {sel.un} · {moeda(o.custo)} · ICMS destacado {numero(o.icms * 100, 1)}%
                      </p>
                    </LinhaBarra>
                  ))}</ul>
                  <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                    Custo na nota: produto, frete, seguro, outras despesas, IPI e ICMS-ST, menos descontos. Não desconta créditos de imposto nem soma a antecipação paga na fronteira. Um NCM pode reunir produtos diferentes: confira os itens antes de concluir que uma origem é mais barata.
                  </p>
                </Quadro>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

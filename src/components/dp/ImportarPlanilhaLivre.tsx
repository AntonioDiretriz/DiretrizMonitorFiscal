import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { db } from "@/lib/dp/db";
import { fmtMoeda, type ModuloFolha, type PlanilhaLida } from "@/lib/dp/folha";
import {
  ajustarModelo, aplicarModelo, cabecalhosDa, lerAbas, letraColuna, modeloSalvo, paraPlanilhaLida, problemasDoModelo, sugerirModelo,
  type AbaPlanilha, type ColunaModelo, type ModeloImportacao, type PapelColuna,
} from "@/lib/dp/modelo-importacao";

export interface ImportacaoLivre {
  planilha: PlanilhaLida | null;
  modelo: ModeloImportacao | null;
  salvarRegra: boolean;
  problemas: string[];
}

/** Regra salva para a empresa + módulo + setor (null se não houver, ou se a tabela ainda não existir). */
export async function buscarRegra(empresaId: string, modulo: ModuloFolha, departamento: string) {
  const { data, error } = await db.from("dp_folha_modelos_importacao")
    .select("aba, linha_cabecalho, pular_sem_codigo, colunas")
    .eq("empresa_id", empresaId).eq("modulo", modulo).eq("departamento", departamento)
    .maybeSingle();
  if (error || !data) return null;
  return modeloSalvo(data);
}

const PAPEIS: { valor: PapelColuna; rotulo: string }[] = [
  { valor: "ignorar", rotulo: "Ignorar" },
  { valor: "codigo", rotulo: "Código do funcionário" },
  { valor: "nome", rotulo: "Nome do funcionário" },
  { valor: "rubrica", rotulo: "Valor (rubrica)" },
];

export function ImportarPlanilhaLivre({ arquivo, modulo, empresaId, departamento, onChange }: {
  arquivo: File;
  modulo: ModuloFolha;
  empresaId: string;
  departamento: string;
  onChange: (r: ImportacaoLivre) => void;
}) {
  const [abas, setAbas] = useState<AbaPlanilha[] | null>(null);
  const [erro, setErro] = useState("");
  const [modelo, setModelo] = useState<ModeloImportacao | null>(null);
  const [regraUsada, setRegraUsada] = useState<{ naoAchadas: string[] } | null>(null);
  const [excluidas, setExcluidas] = useState<Set<number>>(new Set());
  const [salvarRegra, setSalvarRegra] = useState(true);

  // Lê o arquivo e aplica a regra salva (ou uma sugestão, na primeira vez)
  useEffect(() => {
    let vivo = true;
    setAbas(null); setErro(""); setModelo(null); setRegraUsada(null); setExcluidas(new Set());
    (async () => {
      try {
        const lidas = await lerAbas(arquivo);
        if (!lidas.length) throw new Error("A planilha está vazia.");
        const regra = empresaId ? await buscarRegra(empresaId, modulo, departamento) : null;
        if (!vivo) return;
        setAbas(lidas);
        if (regra?.colunas.length) {
          const aba = lidas.find((a) => a.nome === regra.aba) ?? lidas[0];
          const { modelo: m, naoAchadas } = ajustarModelo(aba, regra);
          setModelo(m); setRegraUsada({ naoAchadas });
        } else {
          setModelo(sugerirModelo(lidas[0], modulo));
        }
      } catch (e) {
        if (vivo) setErro((e as Error).message || "Não consegui ler a planilha.");
      }
    })();
    return () => { vivo = false; };
  }, [arquivo, empresaId, modulo, departamento]);

  const aba = abas?.find((a) => a.nome === modelo?.aba) ?? abas?.[0];
  const resultado = useMemo(() => (aba && modelo ? aplicarModelo(aba, modelo) : null), [aba, modelo]);
  const problemas = useMemo(() => (modelo ? problemasDoModelo(modelo) : []), [modelo]);
  const importados = resultado ? resultado.funcionarios.filter((f) => !excluidas.has(f.linha)) : [];
  const totais = resultado?.rubricas.map((_, k) => importados.reduce((s, f) => s + (f.valores[k] ?? 0), 0)) ?? [];

  useEffect(() => {
    const extra = resultado && !importados.length && !problemas.length ? ["Nenhum funcionário para importar com essa regra."] : [];
    onChange({
      planilha: resultado && !problemas.length ? paraPlanilhaLida(resultado, excluidas) : null,
      modelo, salvarRegra, problemas: [...problemas, ...extra],
    });
  }, [resultado, excluidas, salvarRegra, problemas]); // eslint-disable-line react-hooks/exhaustive-deps

  if (erro) return <p className="text-sm text-destructive">{erro}</p>;
  if (!abas || !modelo || !aba || !resultado) {
    return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Lendo a planilha…</p>;
  }

  const trocarAba = (nome: string) => {
    const nova = abas.find((a) => a.nome === nome)!;
    // Mantém a regra montada até aqui: reposiciona as colunas pelos cabeçalhos da outra aba
    const temRegra = modelo.colunas.some((c) => c.papel !== "ignorar");
    if (temRegra) {
      const { modelo: m, naoAchadas } = ajustarModelo(nova, modelo);
      setModelo(m);
      setRegraUsada(naoAchadas.length ? { naoAchadas } : regraUsada);
    } else setModelo(sugerirModelo(nova, modulo));
    setExcluidas(new Set());
  };

  const trocarLinhaCabecalho = (n: number) => {
    if (!Number.isFinite(n) || n < 1 || n > aba.linhas.length) return;
    const cabs = cabecalhosDa(aba.linhas, n);
    const antigos = new Map(modelo.colunas.map((c) => [c.indice, c]));
    setModelo({ ...modelo, linhaCabecalho: n, colunas: cabs.map((cabecalho, indice) => ({ ...(antigos.get(indice) ?? { papel: "ignorar" as const }), cabecalho, indice })) });
    setExcluidas(new Set());
  };

  const mudarColuna = (indice: number, mudanca: Partial<ColunaModelo>) => {
    setModelo({
      ...modelo,
      colunas: modelo.colunas.map((c) => {
        if (c.indice === indice) {
          const nova = { ...c, ...mudanca };
          if (mudanca.papel === "rubrica" && !c.rubricaNome) {
            nova.rubricaNome = modulo === "vr" ? "VALE REFEIÇÃO" : c.cabecalho.toUpperCase();
            nova.rubricaCodigo = modulo === "vr" ? "0253" : "";
          }
          return nova;
        }
        // Código e nome são uma coluna só: marcar outra desmarca a anterior
        if ((mudanca.papel === "codigo" || mudanca.papel === "nome") && c.papel === mudanca.papel) return { ...c, papel: "ignorar" as const };
        return c;
      }),
    });
  };

  const alternar = (linha: number) => setExcluidas((s) => {
    const n = new Set(s);
    if (n.has(linha)) n.delete(linha); else n.add(linha);
    return n;
  });

  const rubCols = modelo.colunas.filter((c) => c.papel === "rubrica");
  const semCodigo = resultado.pulados.filter((p) => p.motivo === "sem código");

  return (
    <div className="space-y-4 rounded-md border p-3">
      {regraUsada ? (
        <p className="flex items-start gap-2 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Regra salva desta empresa aplicada.{regraUsada.naoAchadas.length ? "" : " Confira a prévia e crie a competência."}</span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Diga o que é cada coluna. A regra fica salva para esta empresa e é usada sozinha nas próximas planilhas.</p>
      )}
      {regraUsada?.naoAchadas.length ? (
        <p className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Não achei nesta planilha a(s) coluna(s) {regraUsada.naoAchadas.map((c) => `“${c}”`).join(", ")} da regra salva. Marque de novo abaixo.</span>
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        {abas.length > 1 && (
          <div className="space-y-1.5">
            <Label>Aba da planilha</Label>
            <Select value={aba.nome} onValueChange={trocarAba}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{abas.map((a) => <SelectItem key={a.nome} value={a.nome}>{a.nome}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="linha-cabecalho">Linha do cabeçalho</Label>
          <Input id="linha-cabecalho" type="number" min={1} max={aba.linhas.length} value={modelo.linhaCabecalho}
            onChange={(e) => trocarLinhaCabecalho(Number(e.target.value))} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>O que é cada coluna</Label>
        <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {modelo.colunas.map((c) => (
            <div key={c.indice} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground">{letraColuna(c.indice)}</span>
              <span className="min-w-0 flex-1 truncate" title={c.cabecalho}>{c.cabecalho || <i className="text-muted-foreground">sem título</i>}</span>
              <Select value={c.papel} onValueChange={(v) => mudarColuna(c.indice, { papel: v as PapelColuna })}>
                <SelectTrigger className="h-8 w-48" aria-label={`Coluna ${letraColuna(c.indice)}`}><SelectValue /></SelectTrigger>
                <SelectContent>{PAPEIS.map((p) => <SelectItem key={p.valor} value={p.valor}>{p.rotulo}</SelectItem>)}</SelectContent>
              </Select>
              {c.papel === "rubrica" && (
                <div className="flex w-full gap-2 pl-10">
                  <Input className="h-8" placeholder="Nome da rubrica" value={c.rubricaNome ?? ""}
                    onChange={(e) => mudarColuna(c.indice, { rubricaNome: e.target.value })} aria-label="Nome da rubrica" />
                  <Input className="h-8 w-36" placeholder="Código Domínio" value={c.rubricaCodigo ?? ""}
                    onChange={(e) => mudarColuna(c.indice, { rubricaCodigo: e.target.value })} aria-label="Código da rubrica no Domínio" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={modelo.pularSemCodigo} onCheckedChange={(v) => setModelo({ ...modelo, pularSemCodigo: v === true })} className="mt-0.5" />
        <span>Pular linhas sem código{semCodigo.length ? ` (${semCodigo.length} nesta planilha)` : ""}
          <span className="block text-xs text-muted-foreground">Desmarque para trazer também quem está sem código; ele pode ser preenchido depois na competência.</span>
        </span>
      </label>

      {problemas.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-destructive">{problemas.map((p) => <li key={p}>{p}</li>)}</ul>
      )}

      {!problemas.length && (
        <div className="space-y-1.5">
          <Label>Prévia: {importados.length} funcionário(s){totais.length ? ` · ${resultado.rubricas.map((r, k) => `${r.nome} R$ ${fmtMoeda(totais[k])}`).join(" · ")}` : ""}</Label>
          <p className="text-xs text-muted-foreground">Desmarque quem não deve entrar.</p>
          <div className="max-h-72 overflow-auto rounded border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th className="w-8 p-1.5" />
                  <th className="p-1.5 text-left">Linha</th>
                  <th className="p-1.5 text-left">Código</th>
                  <th className="p-1.5 text-left">Nome</th>
                  {rubCols.map((c, k) => <th key={c.indice} className="p-1.5 text-right">{resultado.rubricas[k]?.nome}</th>)}
                </tr>
              </thead>
              <tbody>
                {resultado.funcionarios.map((f) => {
                  const fora = excluidas.has(f.linha);
                  return (
                    <tr key={f.linha} className={fora ? "text-muted-foreground line-through" : ""}>
                      <td className="p-1.5"><Checkbox checked={!fora} onCheckedChange={() => alternar(f.linha)} aria-label={`Importar ${f.nome}`} /></td>
                      <td className="p-1.5 tabular-nums">{f.linha}</td>
                      <td className="p-1.5 tabular-nums">{f.codigo || "—"}</td>
                      <td className="p-1.5">{f.nome}</td>
                      {f.valores.map((v, k) => <td key={k} className="p-1.5 text-right tabular-nums">{v == null ? "—" : fmtMoeda(v)}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {resultado.pulados.length > 0 && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">{resultado.pulados.length} linha(s) ficaram de fora</summary>
              <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto pl-4">
                {resultado.pulados.map((p) => <li key={p.linha}>Linha {p.linha} ({p.motivo}): {p.texto}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={salvarRegra} onCheckedChange={(v) => setSalvarRegra(v === true)} />
        Salvar esta regra para as próximas planilhas desta empresa{departamento ? ` (setor ${departamento})` : ""}
      </label>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, FileText, Inbox, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { apagarArquivos, ultimasApuracoes, type ArquivosAuditoria } from "@/lib/fronteira/auditoria-arquivos";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { db as supabase } from "@/lib/dp/db";
import { formatBRL, formatCNPJ, formatDateShort, formatPeriodoFiscal } from "@/lib/fronteira/format";
import { exportarConferenciaXLSX } from "@/lib/fronteira/exportar";
import { fimDoPeriodo, insightsDasNotas, type ItensGuardados, type RegimeNcm } from "@/lib/fronteira/insights-ncm";
import type { NotaRelatorio } from "@/lib/fronteira/relatorio-conferencia-pdf";
import { montarContestacao, type NotaContestacao } from "@/lib/fronteira/contestacao";
import { gerarContestacaoPDF } from "@/lib/fronteira/relatorio-contestacao-pdf";
import logoBrancoUrl from "@/assets/logo-diretriz-branco.png";
import { cn } from "@/lib/utils";

interface SessaoHistoricoRow {
  id: string;
  created_at: string;
  periodo_fiscal: string;
  numero_extrato: string | null;
  data_vencimento?: string | null;
  status: string;
  total_casos: number;
  valor_recuperavel: number | null;
  /** Extrato e XMLs guardados (auditorias salvas na Plataforma depois desta versão). */
  arquivos?: { extrato?: unknown; notas?: unknown[] } | null;
  empresa: { id: string; razao_social: string; cnpj: string | null; inscricao_estadual: string | null } | null;
}

interface NotaSessaoRow {
  nnf: string;
  cnpj_emitente: string;
  nome_emitente: string | null;
  valor_nf: number | null;
  icms_sefaz: number | null;
  icms_calculado: number | null;
  diferenca: number | null;
  icms_xml_editado: number | null;
  motivo_edicao: string | null;
  itens_xml?: ItensGuardados | null;
  registro?: string | null;
  contestar?: boolean | null;
  motivo_sefaz?: string | null;
  motivo_resumo?: string | null;
  texto_descricao?: string | null;
}

const COLUNAS_NOTA = "id,nnf,cnpj_emitente,nome_emitente,valor_nf,icms_sefaz,icms_calculado,diferenca,icms_xml_editado,motivo_edicao";
const COLUNAS_CONTESTACAO = "registro,contestar,motivo_sefaz,motivo_resumo,texto_descricao";
const TAMANHO_PAGINA = 1000;

/**
 * Todas as notas da auditoria. O Supabase devolve no máximo 1000 linhas por consulta:
 * busca em páginas para o relatório não sair incompleto. Com `comItens`, traz também os
 * itens guardados e as escolhas da contestação (colunas que ainda não existirem no banco
 * ficam de fora).
 */
export async function carregarNotasDaSessao(sessaoId: string, comItens = false): Promise<NotaSessaoRow[]> {
  const todas: NotaSessaoRow[] = [];
  let colunas = comItens ? `${COLUNAS_NOTA},itens_xml,${COLUNAS_CONTESTACAO}` : COLUNAS_NOTA;
  for (;;) {
    const { data, error } = await supabase
      .from("ff_conferencia_notas")
      .select(colunas)
      .eq("sessao_id", sessaoId)
      .order("nnf")
      .order("id")
      .range(todas.length, todas.length + TAMANHO_PAGINA - 1);
    if (error && colunas.includes(COLUNAS_CONTESTACAO) && /registro|contestar|motivo_sefaz|motivo_resumo|texto_descricao/.test(error.message ?? "")) {
      colunas = colunas.replace(`,${COLUNAS_CONTESTACAO}`, "");
      todas.length = 0;
      continue;
    }
    if (error && colunas !== COLUNAS_NOTA && /itens_xml/.test(error.message ?? "")) {
      colunas = colunas.replace(",itens_xml", "");
      todas.length = 0;
      continue;
    }
    if (error) throw error;
    todas.push(...((data ?? []) as unknown as NotaSessaoRow[]));
    if (!data || data.length < TAMANHO_PAGINA) return todas;
  }
}

const paraRelatorio = (n: NotaSessaoRow): NotaRelatorio & { itens: ItensGuardados | null } => ({
  nNF: n.nnf,
  cnpjEmitente: n.cnpj_emitente,
  nomeEmitente: n.nome_emitente,
  vNF: Number(n.valor_nf ?? 0),
  icmsSefaz: Number(n.icms_sefaz ?? 0),
  icmsCalculado: Number(n.icms_calculado ?? 0),
  diferenca: Number(n.diferenca ?? 0),
  icmsXmlEditado: n.icms_xml_editado != null ? Number(n.icms_xml_editado) : null,
  motivoEdicao: n.motivo_edicao,
  itens: n.itens_xml ?? null,
});

/** Nota salva → dados da contestação (sem escolha salva, vale a sugestão pelos XMLs). */
const paraContestacao = (n: NotaSessaoRow): NotaContestacao => ({
  nNF: n.nnf,
  registro: n.registro ?? null,
  nomeEmitente: n.nome_emitente,
  icmsSefaz: Number(n.icms_sefaz ?? 0),
  icmsCalculado: Number(n.icms_calculado ?? 0),
  icmsXmlEditado: n.icms_xml_editado != null ? Number(n.icms_xml_editado) : null,
  itens: n.itens_xml ?? null,
  contestacao: n.contestar == null ? null : {
    contestar: n.contestar,
    motivo: n.motivo_sefaz ?? undefined,
    resumo: n.motivo_resumo ?? undefined,
    texto: n.texto_descricao ?? undefined,
  },
});

const nomeArquivo = (razao: string, periodo: string) => {
  const empresa = razao.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  const d = new Date();
  const p2 = (v: number) => String(v).padStart(2, "0");
  return `relatorio_icms_fronteira_${empresa || "empresa"}_${periodo.replace("/", "-")}_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.pdf`;
};

/**
 * Auditorias salvas no histórico. Com `empresaId`, mostra só as da empresa;
 * sem ele, mostra todas as do escritório com a coluna Empresa.
 */
export function HistoricoAuditorias({ empresaId }: { empresaId?: string }) {
  const { podeExcluir } = useAuth();
  const [sessaoAberta, setSessaoAberta] = useState<SessaoHistoricoRow | null>(null);
  const [sessaoExcluir, setSessaoExcluir] = useState<SessaoHistoricoRow | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState<string | null>(null);
  const [mostrarAnteriores, setMostrarAnteriores] = useState(false);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const { data, isLoading, error } = useQuery({
    queryKey: ["ff-historico-sessoes", empresaId ?? "todas"],
    queryFn: async (): Promise<SessaoHistoricoRow[]> => {
      // "*" traz as colunas opcionais (data_vencimento, arquivos) só quando já existem no banco.
      let q = supabase
        .from("ff_sessoes_auditoria")
        .select("*, empresa:empresas(id, razao_social, cnpj, inscricao_estadual)")
        .order("created_at", { ascending: false });
      if (empresaId) q = q.eq("empresa_id", empresaId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as SessaoHistoricoRow[];
    },
  });

  useEffect(() => {
    if (error) toast.error("Erro ao carregar histórico", { description: error.message });
  }, [error]);

  async function gerarPdf(sessao: SessaoHistoricoRow, acao: "ver" | "baixar") {
    // A aba precisa ser aberta ainda no clique, senão o navegador bloqueia o pop-up.
    const aba = acao === "ver" ? window.open("", "_blank") : null;
    setGerandoPdf(sessao.id);
    try {
      const [linhas, logo, regimes] = await Promise.all([
        carregarNotasDaSessao(sessao.id, true),
        fetch(logoBrancoUrl).then((r) => {
          if (!r.ok) throw new Error("Falha ao carregar o logo do relatório");
          return r.arrayBuffer();
        }),
        // Regimes por NCM: definem o tipo de cada item (ST, antecipado, uso próprio) e a sugestão do motivo.
        supabase.from("ff_ncms_regimes").select("ncm, regime, vigencia_inicio, vigencia_fim").then(({ data, error }) => {
          if (error) console.error("Regimes de NCM", error);
          return (data ?? []) as RegimeNcm[];
        }),
      ]);
      const relatorio = montarContestacao(linhas.map(paraContestacao), regimes, fimDoPeriodo(sessao.periodo_fiscal));
      // Relatório completo: resumo, quanto pagar e contestar, NCMs, conferência das notas e notas a contestar.
      const notasAnalise = linhas.map(paraRelatorio);
      const analise = { notas: notasAnalise, ncms: insightsDasNotas(notasAnalise, regimes, sessao.periodo_fiscal) };
      const bytes = await gerarContestacaoPDF(
        relatorio,
        {
          razaoSocial: sessao.empresa?.razao_social ?? "",
          cnpj: sessao.empresa?.cnpj,
          inscricaoEstadual: sessao.empresa?.inscricao_estadual,
          periodoFiscal: sessao.periodo_fiscal,
          numeroExtrato: sessao.numero_extrato,
          dataVencimento: sessao.data_vencimento ?? null,
        },
        new Uint8Array(logo),
        analise,
      );
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      if (aba) {
        aba.location.href = url;
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = nomeArquivo(sessao.empresa?.razao_social ?? "", sessao.periodo_fiscal);
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        toast.success("PDF gerado");
      }
    } catch (e) {
      aba?.close();
      toast.error("Erro ao gerar o PDF", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setGerandoPdf(null);
    }
  }

  async function exportarSessao(sessao: SessaoHistoricoRow) {
    const razaoSocial = sessao.empresa?.razao_social ?? "";
    const ie = sessao.empresa?.inscricao_estadual ?? null;
    try {
      const exportRows = (await carregarNotasDaSessao(sessao.id)).map(paraRelatorio);
      await exportarConferenciaXLSX(exportRows, {
        razaoSocial,
        inscricaoEstadual: ie ?? undefined,
        periodoFiscal: sessao.periodo_fiscal,
        totalIcmsSefaz: exportRows.reduce((s, r) => s + r.icmsSefaz, 0),
        totalIcmsCalculado: exportRows.reduce((s, r) => s + r.icmsCalculado, 0),
        totalDiferenca: exportRows.reduce((s, r) => s + r.diferenca, 0),
        tituloArquivo: `conferencia_${sessao.periodo_fiscal.replace("/", "-")}`,
      });
      toast.success("Excel gerado");
    } catch (e) {
      toast.error("Erro ao exportar", { description: String(e) });
    }
  }

  async function excluirSessao(sessao: SessaoHistoricoRow) {
    setExcluindo(true);
    try {
      const { error: errNotas } = await supabase
        .from("ff_conferencia_notas")
        .delete()
        .eq("sessao_id", sessao.id);
      if (errNotas) throw errNotas;
      const { error: errSessao } = await supabase
        .from("ff_sessoes_auditoria")
        .delete()
        .eq("id", sessao.id);
      if (errSessao) throw errSessao;
      await apagarArquivos(sessao.arquivos as Partial<ArquivosAuditoria> | null);
      toast.success("Auditoria excluída");
      setSessaoExcluir(null);
      await queryClient.invalidateQueries({ queryKey: ["ff-historico-sessoes"] });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error("Erro ao excluir", { description: msg });
    } finally {
      setExcluindo(false);
    }
  }

  // Refazer a apuração gera uma auditoria nova: vale a última de cada empresa e período.
  const ultimas = useMemo(() => ultimasApuracoes(data ?? []), [data]);
  const anteriores = (data ?? []).length - ultimas.size;
  const sessoes = (data ?? []).filter((s) => mostrarAnteriores || ultimas.has(s.id));

  if (isLoading) return <Skeleton className="h-40 w-full" />;

  const todas = data ?? [];
  if (todas.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-card/50 p-10 text-center">
        <Inbox className="mx-auto h-8 w-8 text-muted-foreground" />
        <h3 className="mt-3 text-sm font-semibold text-foreground">Nenhuma auditoria salva ainda</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Faça uma conferência e clique em "Salvar no histórico".
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Auditorias salvas</h3>
            <p className="text-xs text-muted-foreground">
              Vale a última apuração salva de cada empresa e período.
            </p>
          </div>
          {anteriores > 0 && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={mostrarAnteriores} onCheckedChange={setMostrarAnteriores} />
              Mostrar apurações anteriores ({anteriores})
            </label>
          )}
        </div>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-5 py-2.5 text-left font-medium">Data</th>
              {!empresaId && <th className="px-5 py-2.5 text-left font-medium">Empresa</th>}
              <th className="px-5 py-2.5 text-left font-medium">Período</th>
              <th className="px-5 py-2.5 text-right font-medium">Notas</th>
              <th className="px-5 py-2.5 text-right font-medium">Diferença</th>
              <th className="px-5 py-2.5 text-left font-medium">Status</th>
              <th className="px-5 py-2.5 text-right font-medium w-44">Ações</th>
            </tr>
          </thead>
          <tbody>
            {sessoes.map((s) => (
              <tr
                key={s.id}
                className={cn(
                  "border-b border-border/60 last:border-0 hover:bg-muted/30 cursor-pointer",
                  !ultimas.has(s.id) && "text-muted-foreground opacity-70",
                )}
                onClick={() => setSessaoAberta(s)}
              >
                <td className="px-5 py-3 text-xs">{formatDateShort(s.created_at)}</td>
                {!empresaId && (
                  <td className="px-5 py-3 text-xs">
                    {s.empresa ? <Link className="hover:underline" to={`/fiscal/fronteira/empresas/${s.empresa.id}`} onClick={(e) => e.stopPropagation()}>{s.empresa.razao_social}</Link> : "—"}
                  </td>
                )}
                <td className="px-5 py-3 text-foreground font-medium">{formatPeriodoFiscal(s.periodo_fiscal)}</td>
                <td className="px-5 py-3 text-right tabular text-xs">{s.total_casos}</td>
                <td
                  className={cn(
                    "px-5 py-3 text-right tabular text-xs font-semibold",
                    Number(s.valor_recuperavel ?? 0) > 0 && "text-emerald-600",
                    Number(s.valor_recuperavel ?? 0) === 0 && "text-muted-foreground",
                    Number(s.valor_recuperavel ?? 0) < 0 && "text-destructive",
                  )}
                >
                  {formatBRL(Number(s.valor_recuperavel ?? 0))}
                </td>
                <td className="px-5 py-3 text-xs">{ultimas.has(s.id) ? s.status : "SUBSTITUÍDA"}</td>
                <td className="px-5 py-3 text-right">
                  <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    {s.arquivos?.extrato && (s.arquivos.notas?.length ?? 0) > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2"
                        title="Reabrir para corrigir (carrega o extrato e os XMLs)"
                        aria-label="Reabrir para corrigir"
                        onClick={() => navigate(`/fiscal/fronteira?reprocessar=${s.id}`)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" className="h-7 px-2" title="Ver notas" aria-label="Ver notas" onClick={() => setSessaoAberta(s)}>
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2"
                      title="Ver relatório de contestação (PDF)"
                      aria-label="Ver relatório de contestação (PDF)"
                      disabled={gerandoPdf !== null}
                      onClick={() => void gerarPdf(s, "ver")}
                    >
                      {gerandoPdf === s.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2"
                      title="Baixar relatório de contestação (PDF)"
                      aria-label="Baixar relatório de contestação (PDF)"
                      disabled={gerandoPdf !== null}
                      onClick={() => void gerarPdf(s, "baixar")}
                    >
                      <Download className="h-3.5 w-3.5" />
                    </Button>
                    {podeExcluir && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-destructive hover:text-destructive"
                        onClick={() => setSessaoExcluir(s)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      <SessaoNotasDialog
        sessao={sessaoAberta}
        onClose={() => setSessaoAberta(null)}
        gerandoPdf={gerandoPdf !== null}
        onPdf={(s) => void gerarPdf(s, "baixar")}
        onExcel={(s) => void exportarSessao(s)}
      />

      <AlertDialog open={sessaoExcluir !== null} onOpenChange={(o) => !o && !excluindo && setSessaoExcluir(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir auditoria?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta ação removerá permanentemente a auditoria
              {sessaoExcluir ? ` de ${formatPeriodoFiscal(sessaoExcluir.periodo_fiscal)}` : ""}
              {" "}e todas as notas conferidas vinculadas. Não é possível desfazer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={excluindo}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={excluindo}
              onClick={(e) => {
                e.preventDefault();
                if (sessaoExcluir) void excluirSessao(sessaoExcluir);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {excluindo ? "Excluindo..." : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SessaoNotasDialog({
  sessao,
  onClose,
  gerandoPdf,
  onPdf,
  onExcel,
}: {
  sessao: SessaoHistoricoRow | null;
  onClose: () => void;
  gerandoPdf: boolean;
  onPdf: (s: SessaoHistoricoRow) => void;
  onExcel: (s: SessaoHistoricoRow) => void;
}) {
  const open = sessao !== null;
  const { data: notas, isLoading } = useQuery({
    queryKey: ["sessao-notas", sessao?.id],
    queryFn: async (): Promise<NotaSessaoRow[]> => {
      if (!sessao) return [];
      return carregarNotasDaSessao(sessao.id);
    },
    enabled: open,
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Auditoria — {sessao ? formatPeriodoFiscal(sessao.periodo_fiscal) : ""}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="flex justify-end gap-2">
            {sessao && (
              <>
                <Button size="sm" variant="outline" onClick={() => onExcel(sessao)}>
                  Exportar Excel
                </Button>
                <Button size="sm" disabled={gerandoPdf} onClick={() => onPdf(sessao)}>
                  <Download className="mr-1.5 h-4 w-4" /> Baixar PDF
                </Button>
              </>
            )}
          </div>
          {isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-[11px] uppercase">
                    <th className="px-3 py-2 text-left font-medium">nNF</th>
                    <th className="px-3 py-2 text-left font-medium">CNPJ</th>
                    <th className="px-3 py-2 text-right font-medium">Valor NF</th>
                    <th className="px-3 py-2 text-right font-medium">SEFAZ</th>
                    <th className="px-3 py-2 text-right font-medium">XML</th>
                    <th className="px-3 py-2 text-right font-medium">Diferença</th>
                  </tr>
                </thead>
                <tbody>
                  {(notas ?? []).map((n, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="px-3 py-2 font-mono">{n.nnf}</td>
                      <td className="px-3 py-2 font-mono">{formatCNPJ(n.cnpj_emitente)}</td>
                      <td className="px-3 py-2 text-right tabular">{formatBRL(Number(n.valor_nf ?? 0))}</td>
                      <td className="px-3 py-2 text-right tabular">{formatBRL(Number(n.icms_sefaz ?? 0))}</td>
                      <td className="px-3 py-2 text-right tabular">
                        {formatBRL(Number(n.icms_calculado ?? 0))}
                        {n.icms_xml_editado != null && (
                          <span className="ml-1 text-[10px] text-muted-foreground">(editado)</span>
                        )}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2 text-right tabular font-medium",
                          Number(n.diferenca ?? 0) > 0 && "text-emerald-600",
                          Number(n.diferenca ?? 0) < 0 && "text-destructive",
                        )}
                      >
                        {formatBRL(Number(n.diferenca ?? 0))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

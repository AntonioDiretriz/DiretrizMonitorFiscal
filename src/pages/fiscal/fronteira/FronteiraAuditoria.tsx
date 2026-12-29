import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { baixarArquivos, guardarArquivos, type ArquivosAuditoria } from "@/lib/fronteira/auditoria-arquivos";
import {
  FileText, FileArchive, Loader2, RotateCcw, CheckCircle2, AlertCircle, Search, Play, XCircle, Pencil, Download, Save, ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { carregarCalculoDasNotas, type CalculoDasNotas } from "@/lib/fronteira/contexto";
import { calcularNotaComOrigem, calcularNotaComoUsoConsumo, type ContextoDaNota, type ItemCalculado } from "@/lib/fronteira/calculo-nota-por-item";
import { ClassificarNcmDialog } from "@/components/fronteira/ncm-calculo/ClassificarNcmDialog";
import { FiltroNotasBar } from "@/components/fronteira/FiltroNotasBar";
import { corDaDiferenca, emCentavos, filtrarNotas, FILTRO_INICIAL, type FiltroNotas } from "@/lib/fronteira/filtro-notas";
import { FonteLegal } from "@/components/fronteira/FonteLegal";
import { ExplicacaoIA } from "@/components/fronteira/ExplicacaoIA";
import { useQuery } from "@tanstack/react-query";
import { fimDoPeriodo, itensParaGuardar, type RegimeNcm } from "@/lib/fronteira/insights-ncm";
import { resolverCalculoDoItem } from "@/lib/fronteira/resolver-calculo-item";
import { contestacaoDa, dataISO, type Contestacao } from "@/lib/fronteira/contestacao";
import { RevisaoContestacao, type NotaRevisao } from "@/components/fronteira/RevisaoContestacao";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import {
  processar,
  parseArquivosXML,
  parseExtratoPDF,
  type ResultadoConferencia,
  type LinhaConferencia,
  type NotaXML,
  type ExtratoSefaz,
} from "@/lib/fronteira/fronteiraFiscal";
import { db as supabase } from "@/lib/dp/db";
import { parseInputNumber } from "@/lib/fronteira/logicas-calculo";
import { exportarConferenciaXLSX, type ConferenciaNotaExport } from "@/lib/fronteira/exportar";

const fmtBRL = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const fmtNum = (n: number) =>
  n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtCNPJ = (c: string) => {
  const d = c.replace(/\D/g, "").padStart(14, "0");
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
};

function getErrorMessage(e: unknown) {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  if (e && typeof e === "object") {
    const err = e as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    return [err.message, err.details, err.hint, err.code]
      .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
      .join(" · ") || JSON.stringify(e);
  }
  return "Erro desconhecido";
}

function normalizarPeriodoFiscal(valor: string) {
  const periodo = valor.trim();
  if (/^\d{2}\/\d{4}$/.test(periodo)) return periodo;

  const meses: Record<string, string> = {
    janeiro: "01",
    fevereiro: "02",
    marco: "03",
    março: "03",
    abril: "04",
    maio: "05",
    junho: "06",
    julho: "07",
    agosto: "08",
    setembro: "09",
    outubro: "10",
    novembro: "11",
    dezembro: "12",
  };

  const match = periodo.toLowerCase().match(/^([a-zá-úç]+)\/(\d{4})$/i);
  if (!match) return null;
  const mes = meses[match[1]];
  return mes ? `${mes}/${match[2]}` : null;
}

type EmpresaCad = {
  id: string;
  razao_social: string;
  cnpj: string;
  inscricao_estadual: string | null;
};

const soDigitos = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

export default function FronteiraAuditoria() {
  const [empresas, setEmpresas] = useState<EmpresaCad[]>([]);
  const [carregandoEmpresas, setCarregandoEmpresas] = useState(true);
  const [empresaId, setEmpresaId] = useState<string>("");
  const empresa = empresas.find((e) => e.id === empresaId) ?? null;
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [xmlFiles, setXmlFiles] = useState<File[]>([]);
  const [resultado, setResultado] = useState<ResultadoConferencia | null>(null);
  const [calculo, setCalculo] = useState<CalculoDasNotas | null>(null);
  const [processando, setProcessando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [xmlsParsed, setXmlsParsed] = useState<NotaXML[]>([]);
  const [validandoXml, setValidandoXml] = useState(false);
  // Chaves "nNF|cnpj" presentes no extrato SEFAZ (matching)
  const [sefazChaves, setSefazChaves] = useState<Set<string> | null>(null);
  // Extrato lido inteiro: registro de cada nota, número do extrato e vencimento vão para a contestação
  const [extrato, setExtrato] = useState<ExtratoSefaz | null>(null);
  const [lendoPDF, setLendoPDF] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const sessaoReprocessar = searchParams.get("reprocessar");
  const [carregandoSessao, setCarregandoSessao] = useState(false);
  const [autoProcessar, setAutoProcessar] = useState(false);

  // Reabrir: baixa o extrato e os XMLs guardados de uma auditoria do histórico
  useEffect(() => {
    if (!sessaoReprocessar) return;
    let cancelado = false;
    (async () => {
      setCarregandoSessao(true);
      try {
        const { data: ses, error } = await supabase
          .from("ff_sessoes_auditoria")
          .select("*")
          .eq("id", sessaoReprocessar)
          .single();
        if (error || !ses) throw error ?? new Error("Auditoria não encontrada");
        const arq = (ses as { arquivos?: ArquivosAuditoria | null }).arquivos;
        if (!arq?.extrato || !arq.notas?.length) {
          throw new Error("Esta auditoria não tem os arquivos guardados. Envie o extrato e os XMLs de novo.");
        }
        const { extrato: pdf, notas } = await baixarArquivos(arq);
        if (cancelado) return;
        setEmpresaId((ses as { empresa_id: string }).empresa_id);
        setResultado(null);
        setPdfFile(pdf);
        setXmlFiles(notas);
        setAutoProcessar(true);
      } catch (e) {
        if (!cancelado) toast.error("Não foi possível reabrir a auditoria", { description: getErrorMessage(e) });
      } finally {
        if (!cancelado) {
          setCarregandoSessao(false);
          setSearchParams({}, { replace: true });
        }
      }
    })();
    return () => { cancelado = true; };
  }, [sessaoReprocessar, setSearchParams]);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("empresas")
        .select("id, razao_social, cnpj, inscricao_estadual")
        .eq("ativa", true)
        .order("razao_social");
      if (error) toast.error("Erro ao carregar empresas", { description: error.message });
      // Só empresas com inscrição estadual fazem auditoria de Fronteira.
      setEmpresas(((data ?? []) as EmpresaCad[]).filter((e) => soDigitos(e.inscricao_estadual)));
      setCarregandoEmpresas(false);
    })();
  }, []);

  // Parse XMLs assim que o usuário envia
  useEffect(() => {
    if (xmlFiles.length === 0) {
      setXmlsParsed([]);
      return;
    }
    let cancelado = false;
    (async () => {
      setValidandoXml(true);
      try {
        const parsed = await parseArquivosXML(xmlFiles);
        if (!cancelado) setXmlsParsed(parsed);
      } catch (e) {
        if (!cancelado) toast.error("Erro ao ler XMLs", { description: String(e) });
      } finally {
        if (!cancelado) setValidandoXml(false);
      }
    })();
    return () => { cancelado = true; };
  }, [xmlFiles]);

  // Parse do PDF para descobrir QUAIS NFs estão no extrato SEFAZ
  useEffect(() => {
    if (!pdfFile) {
      setSefazChaves(null);
      setExtrato(null);
      return;
    }
    let cancelado = false;
    (async () => {
      setLendoPDF(true);
      try {
        const extrato = await parseExtratoPDF(pdfFile);
        if (cancelado) return;
        const set = new Set<string>();
        for (const n of extrato.notas) set.add(`${n.nNF}|${n.cnpjEmitente}`);
        setSefazChaves(set);
        setExtrato(extrato);
      } catch (e) {
        if (!cancelado) {
          toast.error("Erro ao ler PDF do extrato", { description: String(e) });
          setSefazChaves(new Set());
          setExtrato(null);
        }
      } finally {
        if (!cancelado) setLendoPDF(false);
      }
    })();
    return () => { cancelado = true; };
  }, [pdfFile]);

  // XMLs que efetivamente casam com alguma linha do extrato SEFAZ
  const xmlsCasados = useMemo(() => {
    if (!sefazChaves || xmlsParsed.length === 0) return [];
    return xmlsParsed.filter((x) => sefazChaves.has(`${x.nNF}|${x.cnpjEmitente}`));
  }, [xmlsParsed, sefazChaves]);

  const podeProcessar = !!empresa && !!pdfFile && xmlFiles.length > 0 && !lendoPDF;

  useEffect(() => {
    if (autoProcessar && podeProcessar && !validandoXml && sefazChaves && !processando) {
      setAutoProcessar(false);
      void processarAgora();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoProcessar, podeProcessar, validandoXml, sefazChaves, processando]);

  async function processarAgora() {
    if (!pdfFile || !empresa) return;
    setProcessando(true);
    setErro(null);
    try {
      // Perfil fiscal e vínculos NCM → lógica da empresa escolhida;
      // cada item é calculado pela lógica do seu NCM nessa empresa.
      const calculo = await carregarCalculoDasNotas(empresa.id, xmlsCasados);
      const r = await processar(pdfFile, xmlFiles, calculo);
      setCalculo(calculo);
      setResultado(r);
      const ieExtrato = soDigitos(r.empresa.ie);
      const ieEmpresa = soDigitos(empresa.inscricao_estadual);
      if (ieExtrato && ieEmpresa && ieExtrato !== ieEmpresa) {
        toast.warning("O extrato parece ser de outra empresa", {
          description: `IE do extrato: ${r.empresa.ie} · IE de ${empresa.razao_social}: ${empresa.inscricao_estadual}.`,
        });
      }
      if (calculo.ncmsAutomaticos > 0) {
        toast.info(`${calculo.ncmsAutomaticos} NCM(s) classificado(s) automaticamente`, {
          description: 'Pelo cálculo usado nas empresas do mesmo regime. Revise na aba "NCMs e cálculo" da empresa.',
        });
      }
      if (calculo.ncmsAClassificar > 0) {
        toast.warning(`${calculo.ncmsAClassificar} NCM(s) novo(s) aguardam classificação`, {
          description:
            'Classifique na aba "NCMs e cálculo" da empresa; as notas com esses NCMs ficam pendentes.',
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErro(msg);
      toast.error("Erro ao processar", { description: msg });
    } finally {
      setProcessando(false);
    }
  }

  function limpar() {
    setPdfFile(null);
    setXmlFiles([]);
    setResultado(null);
    setErro(null);
    setXmlsParsed([]);
  }

  function onEmpresa(id: string) {
    setResultado(null);
    setErro(null);
    setEmpresaId(id);
  }

  function onPdf(files: File[]) {
    setResultado(null);
    setErro(null);
    setPdfFile(files[0]);
  }

  function onXmls(files: File[]) {
    setResultado(null);
    setErro(null);
    setXmlFiles(files);
  }

  const statusPdf = processando && pdfFile ? "processando" : pdfFile ? "pronto" : "idle";
  const statusXml = processando && xmlFiles.length > 0 ? "processando" : xmlFiles.length > 0 ? "pronto" : "idle";

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-primary">Fiscal · Fronteira</p>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><ShieldCheck className="h-6 w-6 text-primary" />Auditoria ICMS Fronteira</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">Escolha a empresa, envie o extrato SEFAZ-PE e os XMLs das NF-e — cada item é calculado pelo cálculo do seu NCM na empresa.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(pdfFile || xmlFiles.length > 0) && (
            <Button variant="outline" size="sm" onClick={limpar}>
              <RotateCcw className="mr-1.5 h-4 w-4" />
              Nova auditoria
            </Button>
          )}
        </div>
      </div>

      <div className="mb-4 rounded-lg border bg-card p-4">
        <div className="mb-1.5 text-sm font-semibold">1. Empresa</div>
        <p className="mb-3 text-xs text-muted-foreground">
          As notas são calculadas pelos cálculos cadastrados nos NCMs desta empresa (aba
          “NCMs e cálculo”).
        </p>
        {carregandoEmpresas ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando empresas…
          </div>
        ) : empresas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma empresa cadastrada. Cadastre a empresa em Configurações → Empresas antes de auditar.
          </p>
        ) : (
          <Select value={empresaId} onValueChange={onEmpresa} disabled={processando}>
            <SelectTrigger className="md:max-w-md">
              <SelectValue placeholder="Selecione a empresa…" />
            </SelectTrigger>
            <SelectContent>
              {empresas.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.razao_social}
                  {e.cnpj ? ` · ${fmtCNPJ(e.cnpj)}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <DropZone
          titulo="Extrato SEFAZ-PE"
          descricao="Arraste o PDF do extrato emitido pela SEFAZ-PE."
          icone={<FileText className="h-8 w-8" />}
          accept=".pdf,application/pdf"
          multiple={false}
          status={erro && pdfFile ? "erro" : statusPdf}
          resumo={pdfFile?.name ?? null}
          onFiles={onPdf}
        />
        <DropZone
          titulo="Notas fiscais"
          descricao="Arraste XMLs, PDFs (DANFE) ou um .zip com as notas."
          icone={<FileArchive className="h-8 w-8" />}
          accept=".xml,.pdf,.zip,application/xml,text/xml,application/pdf,application/zip"
          multiple
          status={erro && xmlFiles.length > 0 ? "erro" : statusXml}
          resumo={
            xmlFiles.length > 0
              ? `${xmlFiles.length} ${xmlFiles.length === 1 ? "arquivo" : "arquivos"}`
              : null
          }
          onFiles={onXmls}
        />
      </div>

      {/* Painel: lendo XMLs / pronto pra processar */}
      {xmlFiles.length > 0 && (
        <div className="mt-4">
          {validandoXml ? (
            <div className="flex items-center gap-2 rounded-lg border bg-card p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Lendo XMLs…
            </div>
          ) : lendoPDF ? (
            <div className="flex items-center gap-2 rounded-lg border bg-card p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Lendo extrato SEFAZ…
            </div>
          ) : !empresa && pdfFile ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
              <AlertCircle className="h-4 w-4 text-amber-600" />
              Selecione a empresa para processar a auditoria.
            </div>
          ) : podeProcessar && !resultado ? (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-4">
              <div className="text-sm font-semibold flex items-center gap-2 mb-1">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Pronto para processar
              </div>
              <p className="mb-3 text-xs text-muted-foreground">
                Cada item é calculado pelo cálculo do seu NCM em {empresa?.razao_social}. Notas com
                NCM não classificado ou destinadas a outro CNPJ ficam pendentes.
                {sefazChaves &&
                  ` ${sefazChaves.size} NF(s) no extrato · ${xmlsCasados.length} XML(s) casados.`}
              </p>
              <Button onClick={processarAgora} disabled={processando}>
                <Play className="mr-1.5 h-4 w-4" /> Processar auditoria
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {carregandoSessao && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando o extrato e os XMLs da auditoria salva…
        </div>
      )}

      {processando && (
        <div className="mt-6 flex items-center justify-center gap-2 rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Processando conferência…
        </div>
      )}

      {resultado && !processando && (
        <ResultadoView
          resultado={resultado}
          empresa={empresa}
          contextos={calculo?.contextos ?? {}}
          calculo={calculo}
          xmls={xmlsParsed}
          extrato={extrato}
          pdfFile={pdfFile}
          xmlFiles={xmlFiles}
          onClassificado={processarAgora}
        />
      )}
    </>
  );
}

type StatusUpload = "idle" | "processando" | "pronto" | "erro";

interface DropZoneProps {
  titulo: string;
  descricao: string;
  icone: React.ReactNode;
  accept: string;
  multiple: boolean;
  status: StatusUpload;
  resumo: string | null;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}

function DropZone({
  titulo,
  descricao,
  icone,
  accept,
  multiple,
  status,
  resumo,
  onFiles,
  disabled,
}: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      if (disabled) return;
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) onFiles(files);
    },
    [onFiles, disabled],
  );

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) onFiles(files);
    e.target.value = "";
  };

  return (
    <div
      onClick={() => !disabled && status !== "processando" && inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        if (disabled) return;
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      className={cn(
        "group relative flex h-48 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed bg-card p-6 text-center transition-colors",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
        dragOver && "border-primary bg-primary/5",
        status === "pronto" && "border-emerald-500/60 bg-emerald-50/40 dark:bg-emerald-500/5",
        status === "erro" && "border-destructive/60 bg-destructive/5",
        status === "processando" && "cursor-wait opacity-80",
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={onChange}
        disabled={disabled}
      />
      <div className="flex items-center gap-2 text-muted-foreground">
        {status === "processando" ? (
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        ) : status === "pronto" ? (
          <CheckCircle2 className="h-8 w-8 text-emerald-600" />
        ) : status === "erro" ? (
          <AlertCircle className="h-8 w-8 text-destructive" />
        ) : (
          icone
        )}
      </div>
      <div className="text-sm font-semibold">{titulo}</div>
      <div className="max-w-xs text-xs text-muted-foreground">
        {resumo ?? descricao}
      </div>
      {status === "idle" && (
        <div className="text-[11px] text-muted-foreground/70">
          Clique ou arraste o arquivo aqui
        </div>
      )}
    </div>
  );
}

function ResultadoView({
  resultado,
  empresa,
  contextos,
  calculo,
  xmls,
  extrato,
  pdfFile,
  xmlFiles,
  onClassificado,
}: {
  calculo: CalculoDasNotas | null;
  xmls: NotaXML[];
  extrato: ExtratoSefaz | null;
  /** Arquivos enviados: ficam guardados com a auditoria para reabrir depois. */
  pdfFile: File | null;
  xmlFiles: File[];
  resultado: ResultadoConferencia;
  /** Empresa escolhida na auditoria: é nela que a conferência é salva no histórico. */
  empresa: EmpresaCad | null;
  contextos: Record<string, ContextoDaNota>;
  /** Refaz a conferência depois de classificar um NCM. */
  onClassificado: () => void;
}) {
  const [linhaSelecionada, setLinhaSelecionada] = useState<LinhaConferencia | null>(null);
  const [linhaEdicao, setLinhaEdicao] = useState<LinhaConferencia | null>(null);
  const { ownerUserId } = useAuth();

  const isUsoConsumo = resultado.notasConferidas.some(
    (l) => l.memoria?.formulaCodigo === "USO_E_CONSUMO",
  );
  const isIcmsAntecipado = resultado.notasConferidas.some(
    (l) => l.memoria?.formulaCodigo === "ICMS_ANTECIPADO",
  );
  const isFluxo = resultado.notasConferidas.some(
    (l) => l.memoria?.formulaCodigo === "FLUXO_VISUAL",
  );
  const mostrarColunasXML = isUsoConsumo || isIcmsAntecipado || isFluxo;

  type AjusteInfo = {
    original: number;
    novo: number;
    motivo: string;
    usuarioEmail: string | null;
    createdAt: string;
    usoConsumo: boolean;
  };
  // chave: nNF|cnpj
  const [ajustes, setAjustes] = useState<Record<string, AjusteInfo>>({});

  const ie = resultado.empresa.ie || "";
  const periodo = resultado.empresa.periodo || "";

  // Carrega ajustes salvos para a empresa+período e re-aplica
  useEffect(() => {
    let cancelado = false;
    (async () => {
      let q = supabase
        .from("ff_ajustes_conferencia")
        .select("nnf,cnpj_emitente,icms_xml_original,icms_xml_novo,motivo,usuario_email,created_at,uso_consumo")
        .order("created_at", { ascending: true });
      if (ie) q = q.eq("inscricao_estadual", ie);
      if (periodo) q = q.eq("periodo_fiscal", periodo);
      const { data, error } = await q;
      if (cancelado || error || !data) return;
      const map: Record<string, AjusteInfo> = {};
      // último ajuste por chave prevalece (ordem asc → o último sobrescreve)
      for (const r of data) {
        const k = `${r.nnf}|${r.cnpj_emitente}`;
        map[k] = {
          original: Number(r.icms_xml_original),
          novo: Number(r.icms_xml_novo),
          motivo: r.motivo,
          usuarioEmail: r.usuario_email ?? null,
          createdAt: r.created_at,
          usoConsumo: !!r.uso_consumo,
        };
      }
      setAjustes(map);
    })();
    return () => { cancelado = true; };
  }, [ie, periodo]);

  // Linhas com ICMS XML possivelmente sobrescrito + diferenca recalculada
  const linhas = useMemo(() => {
    return resultado.notasConferidas.map((n) => {
      const k = `${n.nNF}|${n.cnpjEmitente}`;
      const aj = ajustes[k];
      if (!aj) return n;
      const icmsCalculado = aj.novo;
      return {
        ...n,
        icmsCalculado,
        diferenca: icmsCalculado - n.icmsSefaz,
      } as LinhaConferencia;
    });
  }, [resultado.notasConferidas, ajustes]);

  // Só muda o que a tabela mostra: totais, exportação e histórico usam todas as linhas.
  const [filtro, setFiltro] = useState<FiltroNotas>(FILTRO_INICIAL);
  const linhasVisiveis = useMemo(() => filtrarNotas(linhas, filtro), [linhas, filtro]);

  const icmsCalculadoTotal = useMemo(
    () => linhas.reduce((s, n) => s + n.icmsCalculado, 0),
    [linhas],
  );
  const diferencaTotal = useMemo(
    () => linhas.reduce((s, n) => s + n.diferenca, 0),
    [linhas],
  );
  const diffOk = Math.abs(diferencaTotal) < 1;

  function valorUsoConsumo(linha: LinhaConferencia): number | null {
    if (!calculo || !linha.chaveAcesso) return null;
    const nota = xmls.find((x) => x.chaveAcesso === linha.chaveAcesso);
    if (!nota) return null;
    const m = calcularNotaComoUsoConsumo(nota, calculo.dados, calculo.contextos[linha.chaveAcesso]);
    return m.suportado ? m.icmsAntecipado : null;
  }

  /** ICMS da nota tratando o emitente como montadora e como fornecedor comum. */
  function valoresPorOrigem(linha: LinhaConferencia): { montadora: number; demais: number } | null {
    if (!calculo || !linha.chaveAcesso) return null;
    const nota = xmls.find((x) => x.chaveAcesso === linha.chaveAcesso);
    if (!nota) return null;
    const ctx = calculo.contextos[linha.chaveAcesso];
    const m = calcularNotaComOrigem(nota, calculo.dados, ctx, "MONTADORA");
    const d = calcularNotaComOrigem(nota, calculo.dados, ctx, "DEMAIS");
    if (!m.suportado || !d.suportado || Math.abs(m.icmsAntecipado - d.icmsAntecipado) < 0.005) return null;
    return { montadora: m.icmsAntecipado, demais: d.icmsAntecipado };
  }

  // Itens de cada nota (NCM, produto, CFOP, valor, ICMS e cálculo do NCM na empresa):
  // alimentam a contestação, a análise por NCM e o relatório em PDF.
  const itensDaNota = useMemo(() => {
    const xmlPorChave = new Map(xmls.map((x) => [x.chaveAcesso || `${x.nNF}|${x.cnpjEmitente}`, x]));
    const xmlPorNota = new Map(xmls.map((x) => [`${x.nNF}|${x.cnpjEmitente}`, x]));
    return (n: LinhaConferencia) => {
      const xml = (n.chaveAcesso ? xmlPorChave.get(n.chaveAcesso) : undefined) ?? xmlPorNota.get(`${n.nNF}|${n.cnpjEmitente}`);
      const ctx = xml ? contextos[xml.chaveAcesso] : undefined;
      return itensParaGuardar(xml, n.memoria, n.icmsCalculado, n.suportado, (i) => {
        if (!calculo || !xml || !ctx?.empresaId) return { tratamento: "INDEFINIDO", logicaNome: null };
        const d = resolverCalculoDoItem({
          ncm: xml.itens![i]!.ncm,
          dataReferencia: xml.data_emissao,
          vinculosDaEmpresa: calculo.dados.vinculosPorEmpresa[ctx.empresaId] ?? [],
          logicas: calculo.dados.logicas,
        });
        if (d.tipo === "CALCULAR") return { tratamento: "CALCULADO", logicaNome: d.logica.nome };
        if (d.tipo === "SEM_COBRANCA") return { tratamento: "SEM_COBRANCA", logicaNome: null };
        return {
          tratamento: d.motivo.endsWith("não classificado para esta empresa") ? "A_CLASSIFICAR" : "INDEFINIDO",
          logicaNome: null,
        };
      });
    };
  }, [xmls, contextos, calculo]);

  // ─── Contestação: sugestão pelos XMLs, revisada pela equipe ───
  const { data: regimes = [] } = useQuery({
    queryKey: ["ff-ncms-regimes"],
    queryFn: async (): Promise<RegimeNcm[]> => {
      const { data, error } = await supabase.from("ff_ncms_regimes").select("ncm, regime, vigencia_inicio, vigencia_fim");
      if (error) console.error("Regimes de NCM", error);
      return (data ?? []) as RegimeNcm[];
    },
  });
  const [escolhas, setEscolhas] = useState<Record<string, Partial<Contestacao>>>({});
  const dataRef = useMemo(() => fimDoPeriodo(normalizarPeriodoFiscal(periodo) ?? ""), [periodo]);
  const registroPorNota = useMemo(
    () => new Map((extrato?.notas ?? []).map((n) => [`${n.nNF}|${n.cnpjEmitente}`, n.registro])),
    [extrato],
  );
  const notasRevisao = useMemo<NotaRevisao[]>(
    () =>
      linhas.map((n) => {
        const chave = `${n.nNF}|${n.cnpjEmitente}`;
        return {
          chave,
          nNF: n.nNF,
          registro: registroPorNota.get(chave) ?? null,
          nomeEmitente: n.nomeEmitente ?? null,
          icmsSefaz: n.icmsSefaz,
          icmsCalculado: n.icmsCalculado,
          // Ajuste manual (ex.: uso e consumo) é o valor declarado da nota.
          icmsXmlEditado: ajustes[chave]?.novo ?? null,
          itens: itensDaNota(n),
        };
      }),
    [linhas, registroPorNota, itensDaNota, ajustes],
  );

  async function salvarAjuste(linha: LinhaConferencia, novoValor: number, motivo: string, usoConsumo: boolean) {
    const k = `${linha.nNF}|${linha.cnpjEmitente}`;
    const original = ajustes[k]?.original ?? linha.icmsCalculado;
    const { data: userData } = await supabase.auth.getUser();
    const email = userData.user?.email ?? null;
    const { error } = await supabase.from("ff_ajustes_conferencia").insert({
      nnf: linha.nNF,
      cnpj_emitente: linha.cnpjEmitente,
      inscricao_estadual: ie || null,
      periodo_fiscal: periodo || null,
      icms_xml_original: original,
      icms_xml_novo: novoValor,
      motivo,
      usuario_email: email,
      usuario_id: userData.user?.id ?? null,
      uso_consumo: usoConsumo,
    });
    if (error) {
      toast.error("Erro ao salvar ajuste", { description: error.message });
      return;
    }
    setAjustes((s) => ({
      ...s,
      [k]: {
        original,
        novo: novoValor,
        motivo,
        usuarioEmail: email,
        createdAt: new Date().toISOString(),
        usoConsumo,
      },
    }));
    toast.success("ICMS XML ajustado");
  }

  // ─── Salvar no histórico (sessoes_auditoria + conferencia_notas) ───
  const [salvandoHistorico, setSalvandoHistorico] = useState(false);
  const [sessaoSalvaId, setSessaoSalvaId] = useState<string | null>(null);

  function montarNotasParaExport(): ConferenciaNotaExport[] {
    return linhas.map((n) => {
      const k = `${n.nNF}|${n.cnpjEmitente}`;
      const aj = ajustes[k];
      return {
        nNF: n.nNF,
        cnpjEmitente: n.cnpjEmitente,
        vNF: n.vNF,
        icmsSefaz: n.icmsSefaz,
        icmsCalculado: n.icmsCalculado,
        diferenca: n.diferenca,
        icmsXmlEditado: aj ? aj.novo : null,
        motivoEdicao: aj ? aj.motivo : null,
        usoConsumo: aj?.usoConsumo ?? false,
      };
    });
  }

  async function exportarExcel() {
    try {
      await exportarConferenciaXLSX(montarNotasParaExport(), {
        razaoSocial: resultado.empresa.razaoSocial,
        inscricaoEstadual: ie,
        periodoFiscal: periodo,
        totalIcmsSefaz: resultado.icmsSefaz,
        totalIcmsCalculado: icmsCalculadoTotal,
        totalDiferenca: diferencaTotal,
        tituloArquivo: `conferencia_${(periodo || "").replace("/", "-") || "atual"}`,
      });
      toast.success("Excel gerado");
    } catch (e) {
      toast.error("Erro ao gerar Excel", { description: String(e) });
    }
  }

  async function salvarNoHistorico(empresaId: string) {
    if (!empresaId) {
      toast.error("Selecione uma empresa cadastrada");
      return;
    }
    setSalvandoHistorico(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const periodoFmt = normalizarPeriodoFiscal(periodo) ?? "00/0000";

      // Guarda o extrato e os XMLs para poder reabrir e corrigir depois.
      const sessaoId = crypto.randomUUID();
      let arquivos: ArquivosAuditoria | null = null;
      if (pdfFile && xmlFiles.length > 0 && ownerUserId) {
        try {
          arquivos = await guardarArquivos(ownerUserId, sessaoId, pdfFile, xmlFiles);
        } catch (e) {
          toast.warning("Arquivos não guardados", {
            description: `A auditoria será salva, mas não poderá ser reaberta. ${getErrorMessage(e)}`,
          });
        }
      }

      const sessaoRow: Record<string, unknown> = {
          id: sessaoId,
          ...(arquivos ? { arquivos } : {}),
          numero_extrato: extrato?.numeroExtrato || null,
          data_vencimento: dataISO(extrato?.dataVencimento),
          empresa_id: empresaId,
          periodo_fiscal: periodoFmt,
          status: "CONCLUIDA",
          passo_atual: 3,
          total_casos: linhas.length,
          total_calculados: linhas.filter((l) => l.suportado).length,
          valor_recuperavel: Number(diferencaTotal.toFixed(2)),
          total_xmls_enviados: resultado.estatisticas.xmlsRecebidos,
          total_xmls_ignorados: resultado.estatisticas.xmlsDescartados,
          total_xmls_descartados: resultado.estatisticas.xmlsDescartados,
          concluida_em: new Date().toISOString(),
          created_by: userData.user?.id ?? null,
      };
      const inserirSessao = (row: Record<string, unknown>) => supabase.from("ff_sessoes_auditoria").insert(row).select("id").single();
      let row = sessaoRow;
      let { data: sessao, error: errSes } = await inserirSessao(row);
      // Banco ainda sem a coluna arquivos: salva sem ela (não dá para reabrir depois).
      if (errSes && /arquivos/.test(errSes.message ?? "")) {
        const { arquivos: _a, ...semArquivos } = row;
        row = semArquivos;
        ({ data: sessao, error: errSes } = await inserirSessao(row));
        if (!errSes)
          toast.warning("Auditoria salva sem os arquivos", {
            description: "Falta rodar no Supabase o SQL 20261229_fronteira_reabrir_auditoria.sql.",
          });
      }
      // Banco ainda sem a coluna data_vencimento: salva sem ela.
      if (errSes && /data_vencimento/.test(errSes.message ?? "")) {
        const { data_vencimento: _, ...semVencimento } = row;
        ({ data: sessao, error: errSes } = await inserirSessao(semVencimento));
      }
      if (errSes || !sessao) throw errSes ?? new Error("Falha ao criar sessão");

      const revisaoPorChave = new Map(notasRevisao.map((n) => [n.chave, n]));
      const notasRows = linhas.map((n) => {
        const k = `${n.nNF}|${n.cnpjEmitente}`;
        const aj = ajustes[k];
        const rev = revisaoPorChave.get(k);
        const c = rev ? contestacaoDa({ ...rev, contestacao: escolhas[k] ?? null }, regimes, dataRef) : null;
        return {
          registro: registroPorNota.get(k) ?? null,
          contestar: c?.contestar ?? false,
          motivo_sefaz: c?.contestar ? c.motivo : null,
          motivo_resumo: c?.contestar ? c.resumo : null,
          texto_descricao: c?.contestar ? c.texto : null,
          itens_xml: rev?.itens ?? null,
          sessao_id: sessao.id,
          nnf: n.nNF,
          cnpj_emitente: n.cnpjEmitente,
          nome_emitente: n.nomeEmitente ?? null,
          valor_nf: Number(n.vNF.toFixed(2)),
          icms_sefaz: Number(n.icmsSefaz.toFixed(2)),
          icms_calculado: Number(n.icmsCalculado.toFixed(2)),
          diferenca: Number(n.diferenca.toFixed(2)),
          icms_xml_editado: aj ? Number(aj.novo.toFixed(2)) : null,
          motivo_edicao: aj ? aj.motivo : null,
          uso_consumo: aj?.usoConsumo ?? false,
        };
      });
      if (notasRows.length > 0) {
        let rows: Record<string, unknown>[] = notasRows;
        let { error: errNotas } = await supabase.from("ff_conferencia_notas").insert(rows);
        // Banco ainda sem as colunas da contestação: salva sem elas (o relatório usa a sugestão automática).
        if (errNotas && /registro|contestar|motivo_sefaz|motivo_resumo|texto_descricao/.test(errNotas.message ?? "")) {
          rows = notasRows.map(({ registro: _r, contestar: _c, motivo_sefaz: _m, motivo_resumo: _s, texto_descricao: _t, ...r }) => r);
          ({ error: errNotas } = await supabase.from("ff_conferencia_notas").insert(rows));
          if (!errNotas) toast.warning("Contestação salva sem as escolhas da equipe", { description: "Falta aplicar a atualização do banco (colunas da contestação)." });
        }
        // Banco ainda sem as colunas dos itens e de uso e consumo: salva sem elas (o PDF sai sem a análise por NCM).
        if (errNotas && /itens_xml|uso_consumo/.test(errNotas.message ?? "")) {
          ({ error: errNotas } = await supabase
            .from("ff_conferencia_notas")
            .insert(rows.map(({ itens_xml: _i, uso_consumo: _u, ...r }) => r)));
          if (!errNotas)
            toast.warning("Notas salvas sem os itens dos XMLs", {
              description: "Falta rodar no Supabase o SQL 20261223b_fronteira_ncm_por_empresa.sql.",
            });
        }
        if (errNotas) {
          await supabase.from("ff_sessoes_auditoria").delete().eq("id", sessao.id);
          throw errNotas;
        }
      }

      setSessaoSalvaId(sessao.id);
      toast.success("Auditoria salva no histórico", {
        description: "Se o período já tinha apuração, esta passa a valer no lugar da anterior.",
      });
    } catch (e) {
      const msg = getErrorMessage(e);
      console.error("Erro ao salvar histórico", e);
      toast.error("Erro ao salvar no histórico", { description: msg });
    } finally {
      setSalvandoHistorico(false);
    }
  }

  function handleClickSalvar() {
    if (sessaoSalvaId) {
      toast.info("Esta conferência já foi salva no histórico");
      return;
    }
    if (!empresa) {
      toast.error("Selecione a empresa da auditoria");
      return;
    }
    salvarNoHistorico(empresa.id);
  }

  return (
    <div className="mt-6 space-y-4">
      <div className="rounded-lg border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid flex-1 gap-3 text-sm md:grid-cols-3">
            <Info
              label="Empresa"
              value={empresa?.razao_social || resultado.empresa.razaoSocial || "—"}
            />
            <Info label="Inscrição estadual" value={resultado.empresa.ie || "—"} />
            <Info label="Período fiscal" value={resultado.empresa.periodo || "—"} />
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={exportarExcel}>
              <Download className="mr-1.5 h-4 w-4" /> Exportar Excel
            </Button>
            <Button
              size="sm"
              onClick={handleClickSalvar}
              disabled={salvandoHistorico || !!sessaoSalvaId}
            >
              {salvandoHistorico ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-1.5 h-4 w-4" />
              )}
              {sessaoSalvaId ? "Salvo no histórico" : "Salvar no histórico"}
            </Button>
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <Card titulo="ICMS SEFAZ" valor={resultado.icmsSefaz} />
        <Card titulo="ICMS calculado (XMLs)" valor={icmsCalculadoTotal} />
        <Card
          titulo="Diferença"
          valor={diferencaTotal}
          destaque={diffOk ? "positivo" : "negativo"}
        />
      </div>

      <div className="rounded-lg border bg-card">
        <div className="flex items-center justify-between px-5 py-3 text-sm">
          <div className="font-semibold">
            Notas conferidas (
            {linhasVisiveis.length === linhas.length
              ? linhas.length
              : `${linhasVisiveis.length} de ${linhas.length}`}
            )
          </div>
          <div className="text-xs text-muted-foreground">
            {resultado.estatisticas.xmlsRecebidos} XMLs recebidos ·{" "}
            {resultado.estatisticas.xmlsDescartados} descartados
          </div>
        </div>
        {linhas.length > 0 && (
          <FiltroNotasBar notas={linhas} filtro={filtro} onChange={setFiltro} />
        )}
        <TooltipProvider delayDuration={150}>
        <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>nNF</TableHead>
              <TableHead>CNPJ emitente</TableHead>
              {mostrarColunasXML && <TableHead>UF</TableHead>}
              <TableHead className="text-right">Valor NF</TableHead>
              {mostrarColunasXML && <>
                <TableHead className="text-right">vProd</TableHead>
                <TableHead className="text-right">Frete</TableHead>
                <TableHead className="text-right">Seguro</TableHead>
                <TableHead className="text-right">Desconto</TableHead>
                <TableHead className="text-right">Outros</TableHead>
                <TableHead className="text-right">IPI</TableHead>
                <TableHead className="text-right">ICMS normal</TableHead>
                <TableHead className="text-right">{isIcmsAntecipado ? "Alíquota" : "DIFAL"}</TableHead>
              </>}
              <TableHead className="text-right">ICMS SEFAZ</TableHead>
              <TableHead className="text-right">{mostrarColunasXML ? "ICMS calculado" : "ICMS XML"}</TableHead>
              <TableHead className="text-right">Diferença</TableHead>
              <TableHead className="w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {linhasVisiveis.length === 0 ? (
              <TableRow>
                <TableCell colSpan={mostrarColunasXML ? 16 : 7} className="py-6 text-center text-sm text-muted-foreground">
                  {linhas.length === 0
                    ? "Nenhuma nota encontrada no extrato."
                    : "Nenhuma nota com esse filtro."}
                </TableCell>
              </TableRow>
            ) : (
              linhasVisiveis.map((n) => {
                const k = `${n.nNF}|${n.cnpjEmitente}`;
                const aj = ajustes[k];
                const xi = n.xmlInfo;
                const aliqAntecipadoPct = n.memoria?.dataDocumento ? n.memoria.aliquotaInternaPct : n.memoria?.antecipacao?.aliquotaInternaPct;
                return (
                <TableRow key={`${n.nNF}-${n.cnpjEmitente}`}>
                  <TableCell className="font-mono text-xs">{n.nNF}</TableCell>
                  <TableCell className="font-mono text-xs">{fmtCNPJ(n.cnpjEmitente)}</TableCell>
                  {mostrarColunasXML && <TableCell className="text-xs">{xi?.ufEmitente ?? "—"}</TableCell>}
                  <TableCell className="text-right">{fmtBRL(n.vNF)}</TableCell>
                  {mostrarColunasXML && <>
                    <TableCell className="text-right text-xs">{xi ? fmtBRL(xi.vProd) : "—"}</TableCell>
                    <TableCell className="text-right text-xs">{xi ? fmtBRL(xi.vFrete) : "—"}</TableCell>
                    <TableCell className="text-right text-xs">{xi ? fmtBRL(xi.vSeg) : "—"}</TableCell>
                    <TableCell className="text-right text-xs">{xi ? fmtBRL(xi.vDesc) : "—"}</TableCell>
                    <TableCell className="text-right text-xs">{xi ? fmtBRL(xi.vOutro) : "—"}</TableCell>
                    <TableCell className="text-right text-xs">{xi ? fmtBRL(xi.vIPI) : "—"}</TableCell>
                    <TableCell className="text-right text-xs">{xi ? fmtBRL(xi.vICMS) : "—"}</TableCell>
                    <TableCell className="text-right text-xs">
                      {aliqAntecipadoPct !== undefined
                        ? `${aliqAntecipadoPct.toString().replace(".", ",")}%`
                        : n.difalUsadoPct !== undefined
                          ? `${n.difalUsadoPct.toString().replace(".", ",")}%`
                          : "—"}
                    </TableCell>
                  </>}
                  <TableCell className="text-right">{fmtBRL(n.icmsSefaz)}</TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {n.suportado ? (
                        <span>{fmtBRL(n.icmsCalculado)}</span>
                      ) : n.memoria?.ncmsPendentes?.length ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => setLinhaSelecionada(n)}
                        >
                          Pendente · classificar
                        </Button>
                      ) : (
                        <span>Pendente</span>
                      )}
                      {aj?.usoConsumo && (
                        <Badge variant="outline" className="text-[10px] py-0 px-1.5">consumo</Badge>
                      )}
                      {aj && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge variant="secondary" className="cursor-default text-[10px] py-0 px-1.5">
                              editado
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-xs space-y-1 text-xs">
                            <div><span className="opacity-70">Original:</span> {fmtBRL(aj.original)}</div>
                            <div><span className="opacity-70">Novo:</span> {fmtBRL(aj.novo)}</div>
                            <div><span className="opacity-70">Motivo:</span> {aj.motivo}</div>
                            <div className="opacity-70">
                              por {aj.usuarioEmail ?? "—"} · {new Date(aj.createdAt).toLocaleString("pt-BR")}
                            </div>
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  </TableCell>
                  <TableCell
                    className={cn(
                      "text-right font-medium tabular-nums",
                      {
                        VERDE: "text-emerald-600",
                        VERMELHO: "text-destructive",
                        CINZA: "text-muted-foreground",
                      }[corDaDiferenca(n.diferenca)],
                    )}
                  >
                    {fmtBRL(emCentavos(n.diferenca))}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2"
                        onClick={() => setLinhaEdicao(n)}
                        title="Editar ICMS XML"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {n.memoria && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2"
                          onClick={() => setLinhaSelecionada(n)}
                          title="Ver detalhes do cálculo"
                        >
                          <Search className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        </div>
        </TooltipProvider>
      </div>
      <RevisaoContestacao
        notas={notasRevisao}
        regimes={regimes}
        dataRef={dataRef}
        escolhas={escolhas}
        travada={!!sessaoSalvaId}
        onChange={(chave, mudanca) => {
          setEscolhas((s) => {
            const novo = { ...s };
            if (mudanca) novo[chave] = mudanca; else delete novo[chave];
            return novo;
          });
        }}
      />
      <MemoriaDialog
        linha={linhaSelecionada}
        empresaId={
          linhaSelecionada?.chaveAcesso
            ? (contextos[linhaSelecionada.chaveAcesso]?.empresaId ?? null)
            : null
        }
        onClose={() => setLinhaSelecionada(null)}
        onClassificado={() => {
          setLinhaSelecionada(null);
          onClassificado();
        }}
      />
      <EditarIcmsDialog
        linha={linhaEdicao}
        valorOriginal={
          linhaEdicao
            ? (ajustes[`${linhaEdicao.nNF}|${linhaEdicao.cnpjEmitente}`]?.original ?? linhaEdicao.icmsCalculado)
            : 0
        }
        consumoInicial={
          linhaEdicao ? !!ajustes[`${linhaEdicao.nNF}|${linhaEdicao.cnpjEmitente}`]?.usoConsumo : false
        }
        valorConsumo={linhaEdicao ? valorUsoConsumo(linhaEdicao) : null}
        valoresOrigem={linhaEdicao ? valoresPorOrigem(linhaEdicao) : null}
        onClose={() => setLinhaEdicao(null)}
        onSalvar={async (valor, motivo, usoConsumo) => {
          if (!linhaEdicao) return;
          await salvarAjuste(linhaEdicao, valor, motivo, usoConsumo);
          setLinhaEdicao(null);
        }}
      />
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}

function Card({
  titulo,
  valor,
  destaque,
}: {
  titulo: string;
  valor: number;
  destaque?: "positivo" | "negativo";
}) {
  return (
    <div className="rounded-lg border bg-card p-5">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">
        {titulo}
      </div>
      <div
        className={cn(
          "mt-2 text-2xl font-semibold tabular-nums",
          destaque === "positivo" && "text-emerald-600",
          destaque === "negativo" && "text-destructive",
        )}
      >
        {fmtBRL(valor)}
      </div>
    </div>
  );
}

function fmtChave(chave?: string) {
  if (!chave) return "—";
  return chave.replace(/(.{4})/g, "$1 ").trim();
}

function MemoriaDialog({
  linha,
  empresaId,
  onClose,
  onClassificado,
}: {
  linha: LinhaConferencia | null;
  empresaId: string | null;
  onClose: () => void;
  onClassificado: () => void;
}) {
  const [classificando, setClassificando] = useState<{ ncm: string; descricao: string } | null>(
    null,
  );
  const open = linha !== null;
  const m = linha?.memoria;
  const diffOk = linha ? Math.abs(linha.diferenca) < 1 : false;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        {linha && m && (
          <>
            <DialogHeader>
              <DialogTitle>Memória de cálculo — NF {linha.nNF}</DialogTitle>
            </DialogHeader>

            <div className="space-y-5 text-sm">
              {/* Identificação */}
              <section className="space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Identificação
                </div>
                <div className="grid gap-1">
                  <KV label="Emitente" value={linha.nomeEmitente} />
                  <KV label="CNPJ" value={fmtCNPJ(linha.cnpjEmitente)} />
                  <KV
                    label="Chave de acesso"
                    value={
                      <span className="break-all font-mono text-xs">
                        {fmtChave(linha.chaveAcesso)}
                      </span>
                    }
                  />
                  <KV label="Arquivo XML" value={linha.nomeArquivo ?? "—"} />
                </div>
              </section>

              {/* Aviso quando não suportado ou ST retida */}
              {m.motivoNaoSuportado && (
                <div
                  className={cn(
                    "rounded-md border p-3 text-sm",
                    m.stJaRetidaNaOrigem
                      ? "border-sky-500/40 bg-sky-500/5 text-sky-900 dark:text-sky-200"
                      : "border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200",
                  )}
                >
                  {m.motivoNaoSuportado}
                </div>
              )}

              {m.ncmsPendentes && m.ncmsPendentes.length > 0 && (
                <section className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    NCMs não classificados para a empresa
                  </div>
                  <ul className="divide-y rounded-md border">
                    {m.ncmsPendentes.map((p) => (
                      <li key={p.ncm} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span>
                          <span className="font-mono text-xs">{p.ncm}</span>
                          <span className="ml-2 text-xs text-muted-foreground">{p.descricao}</span>
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!empresaId}
                          onClick={() => setClassificando(p)}
                        >
                          Classificar agora
                        </Button>
                      </li>
                    ))}
                  </ul>
                  {!empresaId && (
                    <p className="text-xs text-muted-foreground">
                      Cadastre a empresa destinatária para classificar os NCMs.
                    </p>
                  )}
                </section>
              )}

              {m.itensCalculo && m.itensCalculo.length > 0 && (
                <ItensCalculoTabela itens={m.itensCalculo} />
              )}

              {/* Detalhamento estruturado da nota inteira por fórmula */}
              {m.suportado && !m.stJaRetidaNaOrigem && m.formulaCodigo === "ST_PESO_LEGISLACAO" && m.pesoLegis && (
                <MemoriaPesoLegislacao pesoLegis={m.pesoLegis} aliquotaPct={m.aliquotaInternaPct} />
              )}

              {m.suportado && m.formulaCodigo === "USO_E_CONSUMO" && m.usoConsumo && (
                <MemoriaUsoConsumo usoConsumo={m.usoConsumo} />
              )}

              {m.suportado && m.formulaCodigo === "ICMS_ANTECIPADO" && m.antecipacao && (
                <MemoriaIcmsAntecipado antecipacao={m.antecipacao} />
              )}

              {m.suportado && m.dataDocumento && (
                <section className="space-y-3">
                  <KV
                    label="Data de emissão"
                    value={m.dataDocumento.split("-").reverse().join("/")}
                  />
                  {m.avisos?.map((aviso, i) => <p key={i} className="text-muted-foreground">{aviso}</p>)}
                  {m.recolhimento && <><KV label="Código de receita" value={m.recolhimento.codigoReceita} /><p>{m.recolhimento.prazo}</p><FonteLegal {...m.recolhimento.fundamento} /></>}
                </section>
              )}

              {m.suportado && (m.trace?.length ?? 0) > 0 && (
                <ExplicacaoIA
                  passos={(m.trace ?? []).map((p) => ({ passo: p.passo, valor: p.valor, detalhe: p.detalhe, fundamento: p.fundamento }))}
                  avisos={m.avisos ?? []}
                  valor={linha.icmsCalculado}
                  dataRef={m.dataDocumento}
                />
              )}

              {/* Conferência */}
              <section className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Conferência
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <MiniCard label="ICMS conforme SEFAZ" value={fmtBRL(linha.icmsSefaz)} />
                  <MiniCard label="ICMS calculado" value={fmtBRL(linha.icmsCalculado)} />
                  <MiniCard
                    label="Diferença"
                    value={fmtBRL(linha.diferenca)}
                    tone={diffOk ? "positivo" : "negativo"}
                  />
                </div>
                {!diffOk && (
                  <p className="text-xs text-muted-foreground">
                    {linha.diferenca < 0
                      ? "SEFAZ cobrou a mais do que o calculado."
                      : "SEFAZ cobrou a menos do que o calculado."}
                  </p>
                )}
              </section>

              {/* Trace passo a passo (ST por peso da nota inteira tem renderização estruturada) */}
              {m.trace && m.trace.length > 0 && !(m.formulaCodigo === "ST_PESO_LEGISLACAO" && m.pesoLegis) && (
                <section className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Memória passo a passo
                  </div>
                  <div className="rounded-md border bg-muted/30 p-3 font-mono text-xs space-y-0.5">
                    {m.trace.map((p, i) => (
                      <div key={i} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-4">
                          <span className="whitespace-pre-wrap">
                            <span className="font-semibold">{p.passo}</span>
                            {p.detalhe && <span className="text-muted-foreground"> — {p.detalhe}</span>}
                          </span>
                          <span className="tabular-nums">{fmtNum(p.valor)}</span>
                        </div>
                        {p.fundamento && <FonteLegal {...p.fundamento} />}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Dados técnicos */}
              <Collapsible>
                <CollapsibleTrigger className="text-xs font-medium text-muted-foreground underline-offset-2 hover:underline">
                  Ver dados técnicos
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-2 space-y-1 rounded-md border bg-muted/30 p-3 text-xs">
                  <KV
                    label="CSTs encontrados no XML"
                    value={m.cstsEncontrados.length ? m.cstsEncontrados.join(", ") : "—"}
                  />
                  <KV label="vST total no XML" value={fmtBRL(m.vST)} />
                  <KV
                    label="ST já retida na origem?"
                    value={m.stJaRetidaNaOrigem ? "Sim" : "Não"}
                  />
                </CollapsibleContent>
              </Collapsible>

            </div>

            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Fechar</Button>
              </DialogClose>
            </DialogFooter>
          </>
        )}
        {classificando && empresaId && (
          <ClassificarNcmDialog
            empresaId={empresaId}
            ncm={classificando.ncm}
            descricao={classificando.descricao || null}
            open
            onOpenChange={(o) => !o && setClassificando(null)}
            onSalvo={() => {
              setClassificando(null);
              onClassificado();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function KV({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[160px_1fr] gap-2 text-xs">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}

function CalcRow({
  label,
  value,
  sign,
  rawRight,
  bold,
}: {
  label: string;
  value?: number;
  sign?: "+" | "−" | "=";
  rawRight?: string;
  bold?: boolean;
}) {
  const right =
    rawRight ??
    (value !== undefined
      ? `${sign && sign !== "=" ? sign + " " : sign === "=" ? "= " : ""}R$ ${value.toLocaleString(
          "pt-BR",
          { minimumFractionDigits: 2, maximumFractionDigits: 2 },
        )}`
      : "");
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-0.5", bold && "font-bold")}>
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{right}</span>
    </div>
  );
}

function MiniCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "positivo" | "negativo";
}) {
  return (
    <div className="rounded-md border bg-card p-3">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 text-base font-semibold tabular-nums",
          tone === "positivo" && "text-emerald-600",
          tone === "negativo" && "text-destructive",
        )}
      >
        {value}
      </div>
    </div>
  );
}

const fmtKg = (n: number) =>
  n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " kg";

const fmtUn = (n: number) =>
  n.toLocaleString("pt-BR", { maximumFractionDigits: 0 });

const fmtMoneyKg = (n: number) =>
  n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

function MemoriaPesoLegislacao({
  pesoLegis,
  aliquotaPct,
}: {
  pesoLegis: NonNullable<import("@/lib/fronteira/fronteiraFiscal").MemoriaCalculo["pesoLegis"]>;
  aliquotaPct: number;
}) {
  const v = pesoLegis.validacaoCruzada;
  return (
    <>
      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Dados da NF (do XML)
        </div>
        <div className="rounded-md border bg-muted/30 p-3 text-xs">
          <KV label="Peso bruto" value={fmtKg(pesoLegis.pesoBrutoNF)} />
          <KV label="Quantidade total" value={`${fmtUn(pesoLegis.quantidadeTotal)} unidades`} />
          <KV label="ICMS destacado (Σ vICMS)" value={fmtBRL(pesoLegis.icmsDestacadoNF)} />
        </div>
      </section>

      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Cálculo item a item
        </div>
        <div className="overflow-x-auto rounded-md border bg-muted/30">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead>NCM</TableHead>
                <TableHead className="text-right">Qtd</TableHead>
                <TableHead className="text-right">Peso un.</TableHead>
                <TableHead className="text-right">Peso total</TableHead>
                <TableHead className="text-right">Legisl. (R$/kg)</TableHead>
                <TableHead className="text-right">BC item</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pesoLegis.itens.map((it) => (
                <TableRow key={it.numero}>
                  <TableCell className="font-mono text-xs">{it.numero}</TableCell>
                  <TableCell className="text-xs">
                    {it.descricao || "—"}
                    {it.fontePeso === "MEDIA" && (
                      <span className="ml-1 text-[10px] text-amber-600">[peso médio]</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{it.ncm}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs">
                    {fmtUn(it.qtd)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-xs">
                    {fmtKg(it.pesoUnitario)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-xs">
                    {fmtKg(it.pesoTotal)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-xs">
                    {fmtMoneyKg(it.legislacao)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-xs">
                    {fmtBRL(it.bcItem)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="font-semibold">
                <TableCell />
                <TableCell>TOTAL</TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums text-xs">
                  {fmtUn(pesoLegis.quantidadeTotal)}
                </TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums text-xs">
                  {fmtKg(v.somaPesos)}
                </TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums text-xs">
                  {fmtBRL(pesoLegis.bcTotal)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Validação cruzada
        </div>
        <div className="rounded-md border bg-muted/30 p-3 font-mono text-xs">
          <div className="flex justify-between"><span>Soma dos pesos por item</span><span className="tabular-nums">{fmtKg(v.somaPesos)}</span></div>
          <div className="flex justify-between"><span>Peso bruto da NF (XML)</span><span className="tabular-nums">{fmtKg(v.pesoBrutoNF)}</span></div>
          <div className={cn("flex justify-between font-semibold", v.ok ? "text-emerald-600" : "text-amber-600")}>
            <span>Diferença</span>
            <span className="tabular-nums">{fmtKg(v.diferenca)} {v.ok ? "✓" : "⚠"}</span>
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Aplicação da alíquota
        </div>
        <div className="rounded-md border bg-muted/30 p-3 font-mono text-xs">
          <CalcRow label="Base de Cálculo total" value={pesoLegis.bcTotal} />
          <CalcRow label="× Alíquota interna" rawRight={`× ${aliquotaPct.toFixed(2)}%`} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="ICMS bruto" sign="=" value={pesoLegis.icmsBruto} />
          <CalcRow label="− ICMS destacado na NF (Σ vICMS)" sign="−" value={pesoLegis.icmsDestacadoNF} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="ICMS antecipado calculado" sign="=" value={pesoLegis.icmsCalculado} bold />
        </div>
      </section>

      {pesoLegis.avisos.length > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="mb-1 font-semibold">Avisos</div>
          <ul className="list-disc space-y-1 pl-4">
            {pesoLegis.avisos.map((a, i) => <li key={i}>{a}</li>)}
          </ul>
        </div>
      )}
    </>
  );
}

function MemoriaUsoConsumo({
  usoConsumo,
}: {
  usoConsumo: NonNullable<import("@/lib/fronteira/fronteiraFiscal").MemoriaCalculo["usoConsumo"]>;
}) {
  const u = usoConsumo;
  return (
    <>
      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Valores do XML (NF-e)
        </div>
        <div className="rounded-md border bg-muted/30 p-3 text-xs">
          <KV label="vProd (produtos)" value={fmtBRL(u.vProd)} />
          <KV label="vFrete" value={fmtBRL(u.vFrete)} />
          <KV label="vSeg" value={fmtBRL(u.vSeg)} />
          <KV label="vOutro" value={fmtBRL(u.vOutro)} />
          <KV label="vIPI" value={fmtBRL(u.vIPI)} />
          <KV label="vICMS (ICMS normal)" value={fmtBRL(u.vICMS)} />
          <KV
            label="vDesc (conferência)"
            value={<><span>{fmtBRL(u.vDesc)}</span><span className="ml-2 text-[10px] text-muted-foreground">não entra na fórmula</span></>}
          />
        </div>
      </section>

      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          DIFAL (Diferencial de Alíquota)
        </div>
        <div className="rounded-md border bg-muted/30 p-3 text-xs">
          {u.fonteDifal === "xml" ? (
            <>
              <KV
                label="Alíquota interna do destino (XML — pICMSUFDest)"
                value={`${(u.aliqInternaDestPct ?? 0).toFixed(2).replace(".", ",")}%`}
              />
              <KV
                label="Alíquota interestadual (XML — pICMSInter)"
                value={`${(u.aliqInterestadualPct ?? 0).toFixed(2).replace(".", ",")}%`}
              />
              <KV
                label="DIFAL = interna − interestadual"
                value={<strong>{u.difalPercentual.toFixed(2).replace(".", ",")}%</strong>}
              />
              <p className="mt-2 text-[11px] text-muted-foreground">
                Valores lidos diretamente do grupo <code>ICMSUFDest</code> do XML.
              </p>
            </>
          ) : (
            <>
              <KV
                label="DIFAL (parâmetro da lógica — fallback)"
                value={<strong>{u.difalPercentual.toFixed(2).replace(".", ",")}%</strong>}
              />
              <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                O XML desta NF não contém o grupo <code>ICMSUFDest</code>. Foi usado o DIFAL cadastrado como fallback na lógica.
              </p>
            </>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Cálculo Uso e Consumo
        </div>
        <div className="rounded-md border bg-muted/30 p-3 font-mono text-xs">
          <CalcRow label="Valor dos produtos (vProd)" sign="+" value={u.vProd} />
          <CalcRow label="Despesas (vFrete + vSeg)" sign="+" value={u.despesas} />
          <CalcRow label="Outros (vOutro)" sign="+" value={u.vOutro} />
          <CalcRow label="IPI (vIPI)" sign="+" value={u.vIPI} />
          <CalcRow label="ICMS normal (vICMS)" sign="−" value={u.vICMS} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="Base Uso e Consumo" sign="=" value={u.baseUsoConsumo} bold />
          <CalcRow label={`÷ divisor (${u.divisor.toString().replace(".", ",")})`} rawRight={`÷ ${u.divisor.toString().replace(".", ",")}`} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="Base dividida" sign="=" value={u.baseDividida} />
          <CalcRow label={`× DIFAL ${u.difalPercentual.toString().replace(".", ",")}%`} rawRight={`× ${(u.difalPercentual / 100).toFixed(4)}`} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="ICMS Uso e Consumo calculado" sign="=" value={u.icmsCalculado} bold />
        </div>
        <p className="text-[11px] text-muted-foreground">
          Fórmula: <code>((vProd + vFrete + vSeg + vOutro + vIPI − vICMS) ÷ {u.divisor.toString().replace(".", ",")}) × ({u.difalPercentual.toString().replace(".", ",")}% ÷ 100)</code>
        </p>
      </section>
    </>
  );
}

function MemoriaIcmsAntecipado({
  antecipacao,
}: {
  antecipacao: NonNullable<import("@/lib/fronteira/fronteiraFiscal").MemoriaCalculo["antecipacao"]>;
}) {
  const a = antecipacao;
  return (
    <>
      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Valores do XML (NF-e)
        </div>
        <div className="rounded-md border bg-muted/30 p-3 text-xs">
          <KV label="vProd (produtos)" value={fmtBRL(a.vProd)} />
          <KV label="vFrete" value={fmtBRL(a.vFrete)} />
          <KV label="vSeg" value={fmtBRL(a.vSeg)} />
          <KV label="vOutro" value={fmtBRL(a.vOutro)} />
          <KV label="vIPI" value={fmtBRL(a.vIPI)} />
          <KV
            label="vICMS (ICMS normal)"
            value={<><span>{fmtBRL(a.vICMS)}</span><span className="ml-2 text-[10px] text-muted-foreground">crédito de origem</span></>}
          />
          <KV
            label="vDesc (conferência)"
            value={<><span>{fmtBRL(a.vDesc)}</span><span className="ml-2 text-[10px] text-muted-foreground">não entra na fórmula</span></>}
          />
        </div>
      </section>

      <section className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Cálculo ICMS Antecipado
        </div>
        <div className="rounded-md border bg-muted/30 p-3 font-mono text-xs">
          <CalcRow label="Valor dos produtos (vProd)" sign="+" value={a.vProd} />
          <CalcRow label="Despesas (vFrete + vSeg)" sign="+" value={a.despesas} />
          <CalcRow label="Outros (vOutro)" sign="+" value={a.vOutro} />
          <CalcRow label="IPI (vIPI)" sign="+" value={a.vIPI} />
          <CalcRow label="ICMS normal (vICMS)" sign="−" value={a.vICMS} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="Base" sign="=" value={a.base} bold />
          <CalcRow label={`÷ divisor (${a.divisor.toString().replace(".", ",")})`} rawRight={`÷ ${a.divisor.toString().replace(".", ",")}`} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="Base dividida" sign="=" value={a.baseDividida} />
          <CalcRow label={`× Alíquota interna ${a.aliquotaInternaPct.toString().replace(".", ",")}%`} rawRight={`× ${(a.aliquotaInternaPct / 100).toFixed(4)}`} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="ICMS bruto" sign="=" value={a.icmsBruto} />
          <CalcRow label="− vICMS (crédito de origem)" sign="−" value={a.vICMS} />
          <div className="my-1 border-t border-border" />
          <CalcRow label="ICMS Antecipado calculado" sign="=" value={a.icmsCalculado} bold />
        </div>
        <p className="text-[11px] text-muted-foreground">
          Fórmula: <code>((vProd + vFrete + vSeg + vOutro + vIPI − vICMS) ÷ {a.divisor.toString().replace(".", ",")}) × {a.aliquotaInternaPct.toString().replace(".", ",")}% − vICMS</code>
        </p>
      </section>
    </>
  );
}

function EditarIcmsDialog({
  linha,
  valorOriginal,
  consumoInicial,
  valorConsumo,
  valoresOrigem,
  onClose,
  onSalvar,
}: {
  linha: LinhaConferencia | null;
  /** Valor calculado antes de qualquer ajuste manual. */
  valorOriginal: number;
  consumoInicial: boolean;
  /** ICMS da nota pela lógica de Uso e Consumo (null quando não dá para calcular). */
  valorConsumo: number | null;
  /** ICMS com a MVA de montadora e com a dos demais (null quando os NCMs não diferenciam). */
  valoresOrigem: { montadora: number; demais: number } | null;
  onClose: () => void;
  onSalvar: (valor: number, motivo: string, usoConsumo: boolean) => Promise<void>;
}) {
  const open = linha !== null;
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [usoConsumo, setUsoConsumo] = useState(false);
  const fmtCampo = (n: number) => n.toFixed(2).replace(".", ",");

  useEffect(() => {
    if (linha) {
      setValor(fmtCampo(linha.icmsCalculado));
      setMotivo("");
      setUsoConsumo(consumoInicial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linha]);

  function alternarConsumo(marcado: boolean) {
    setUsoConsumo(marcado);
    if (marcado && valorConsumo !== null) setValor(fmtCampo(valorConsumo));
    if (!marcado) setValor(fmtCampo(valorOriginal));
  }

  if (!linha) {
    return (
      <Dialog open={false} onOpenChange={() => onClose()}>
        <DialogContent />
      </Dialog>
    );
  }

  const novoValor = parseInputNumber(valor);
  const valorValido = Number.isFinite(novoValor) && novoValor >= 0;
  const alterado =
    valorValido && (Math.abs(novoValor - linha.icmsCalculado) > 0.0001 || usoConsumo !== consumoInicial);
  const motivoOk = motivo.trim().length > 0;
  const podeSalvar = alterado && motivoOk && !salvando;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Editar ICMS XML — NF {linha.nNF}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="rounded-md border bg-muted/30 p-3 text-xs space-y-1">
            <div className="flex justify-between"><span className="text-muted-foreground">Valor atual</span><span className="tabular-nums font-medium">{fmtBRL(linha.icmsCalculado)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">ICMS SEFAZ</span><span className="tabular-nums">{fmtBRL(linha.icmsSefaz)}</span></div>
          </div>
          <label className="flex items-start gap-2 rounded-md border p-3 cursor-pointer">
            <Checkbox
              checked={usoConsumo}
              onCheckedChange={(v) => alternarConsumo(v === true)}
              className="mt-0.5"
            />
            <span className="space-y-0.5">
              <span className="block text-xs font-medium">É uso e consumo</span>
              <span className="block text-[11px] text-muted-foreground">
                {valorConsumo !== null
                  ? `Recalcula a nota pela lógica de Uso e Consumo (DIFAL do XML): ${fmtBRL(valorConsumo)}.`
                  : "Não foi possível calcular Uso e Consumo para esta nota; informe o valor manualmente."}
              </span>
            </span>
          </label>
          {valoresOrigem && !usoConsumo && (
            <div className="space-y-2 rounded-md border p-3">
              <span className="block text-xs font-medium">Origem da mercadoria (MVA)</span>
              <span className="block text-[11px] text-muted-foreground">
                Esta nota tem NCM com MVA própria de montadora. Use quando a origem for diferente
                do cadastro de montadoras do perfil fiscal.
              </span>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setValor(fmtCampo(valoresOrigem.montadora));
                    if (!motivo.trim()) setMotivo("Mercadoria vinda da montadora: MVA de montadora.");
                  }}
                >
                  Montadora: {fmtBRL(valoresOrigem.montadora)}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setValor(fmtCampo(valoresOrigem.demais));
                    if (!motivo.trim()) setMotivo("Fornecedor que não é montadora: MVA dos demais fornecedores.");
                  }}
                >
                  Demais fornecedores: {fmtBRL(valoresOrigem.demais)}
                </Button>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-medium">Novo ICMS XML (R$)</label>
            <Input
              inputMode="decimal"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              placeholder="0,00"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">
              Motivo da alteração <span className="text-destructive">*</span>
            </label>
            <Textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Descreva o motivo do ajuste manual…"
              rows={3}
            />
            {!motivoOk && (
              <p className="text-[11px] text-muted-foreground">Obrigatório para salvar.</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={salvando}>Cancelar</Button>
          </DialogClose>
          <Button
            disabled={!podeSalvar}
            onClick={async () => {
              setSalvando(true);
              try {
                await onSalvar(novoValor, motivo.trim(), usoConsumo);
              } finally {
                setSalvando(false);
              }
            }}
          >
            {salvando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


/** Cálculo item a item: NCM (e prefixo casado), lógica do NCM na empresa e valor. */
function ItensCalculoTabela({ itens }: { itens: ItemCalculado[] }) {
  return (
    <section className="space-y-2">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Cálculo por item
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead>Descrição</TableHead>
              <TableHead>NCM</TableHead>
              <TableHead>Lógica</TableHead>
              <TableHead className="text-right">ICMS</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {itens.map((it) => (
              <TableRow key={it.numero}>
                <TableCell className="text-xs">{it.numero}</TableCell>
                <TableCell className="max-w-48 truncate text-xs" title={it.descricao}>
                  {it.descricao || "—"}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {it.ncm}
                  {it.ncmCasado !== it.ncm.replace(/\D/g, "") && (
                    <span className="block text-muted-foreground">via {it.ncmCasado}</span>
                  )}
                </TableCell>
                <TableCell className="text-xs">
                  {it.tipo === "SEM_COBRANCA" ? (
                    <>
                      Sem cobrança
                      <span className="block text-muted-foreground">{it.fundamento}</span>
                    </>
                  ) : (
                    it.logicaNome
                  )}
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums">
                  {fmtBRL(it.valor)}
                  {it.rateado && <span className="block text-muted-foreground">rateado</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

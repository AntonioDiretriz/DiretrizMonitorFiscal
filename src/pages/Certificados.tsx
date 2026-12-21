import { useEffect, useState, useRef, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import * as forge from "node-forge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, KeyRound, AlertTriangle, XCircle, CheckCircle2, Trash2, Pencil, FileKey2, Printer, ScanSearch, ChevronsUpDown, ChevronUp, ChevronDown, RefreshCw, Mail, MailOpen, MousePointerClick, Clock, Eye } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ExportButton } from "@/components/ExportButton";
import { useToast } from "@/hooks/use-toast";
import { FrequenciaAvisos } from "@/components/FrequenciaAvisos";
import { textoDias, useAvisos } from "@/lib/avisos";
import { format, differenceInDays } from "date-fns";
import type { Tables } from "@/integrations/supabase/types";

type Certificado = Tables<"certificados">;

function formatDocumento(v: string) {
  const d = v.replace(/\D/g, "");
  if (d.length <= 11) {
    // CPF: 000.000.000-00
    return d
      .slice(0, 11)
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  }
  // CNPJ: 00.000.000/0000-00
  return d
    .slice(0, 14)
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

const EMPTY_FORM = { empresa: "", cnpj: "", tipo: "A1", data_vencimento: "", senha_certificado: "", email_cliente: "" };

export default function Certificados() {
  const { dias: diasAviso, etapas: etapasAviso } = useAvisos("certificado");
  const { user, ownerUserId } = useAuth();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const [certificados, setCertificados] = useState<Certificado[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [fileParaLer, setFileParaLer] = useState<File | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [isRenovando, setIsRenovando] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string | null>(() => searchParams.get("filtro"));
  const [search, setSearch] = useState("");

  type SortCol = "empresa" | "cnpj" | "tipo" | "data_vencimento" | "dias" | "status";
  type SortDir = "asc" | "desc";
  const [sortCol, setSortCol] = useState<SortCol>("data_vencimento");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [emailNotificacoes, setEmailNotificacoes] = useState<any[]>([]);
  const [drawerCert, setDrawerCert] = useState<Certificado | null>(null);

  const loadEmailNotificacoes = useCallback(async () => {
    if (!user) return;
    const { data } = await (supabase as any)
      .from("email_notificacoes")
      .select("*, email_aberturas(id, aberto_em, ip_abertura, dispositivo)")
      .eq("tipo", "certificado")
      .order("enviado_em", { ascending: false })
      .limit(50);
    setEmailNotificacoes(data || []);
  }, [user]);

  useEffect(() => { loadEmailNotificacoes(); }, [loadEmailNotificacoes]);

  const handleSort = (col: SortCol) => {
    if (sortCol === col) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortCol(col); setSortDir("asc"); }
  };

  const loadCertificados = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("certificados")
      .select("*")
      .order("data_vencimento", { ascending: true });
    setCertificados(data || []);
  }, [user]);

  useEffect(() => { loadCertificados(); }, [loadCertificados]);

  // Realtime: recarrega para todos os usuários quando há insert/update/delete
  useEffect(() => {
    if (!ownerUserId) return;
    const channel = supabase
      .channel("certificados-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "certificados" }, () => {
        loadCertificados();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [ownerUserId, loadCertificados]);

  // Sincroniza filtro com parâmetro da URL (?filtro=a_expirar | vencido | ativo)
  useEffect(() => {
    const filtro = searchParams.get("filtro");
    setStatusFilter(filtro);
  }, [searchParams]);

  // ── Leitura do certificado A1 ────────────────────────────────────────────
  const lerCertificado = () => {
    if (!fileParaLer) {
      toast({ title: "Selecione o arquivo", description: "Faça o upload do arquivo .PFX / .P12 primeiro.", variant: "destructive" });
      return;
    }
    if (!form.senha_certificado) {
      toast({ title: "Senha necessária", description: "Digite a senha do certificado antes de ler.", variant: "destructive" });
      return;
    }

    setIsReading(true);
    const reader = new FileReader();
    reader.onload = function (event) {
      try {
        const arrayBuffer = event.target?.result as ArrayBuffer;
        const binaryString = Array.from(new Uint8Array(arrayBuffer)).map(b => String.fromCharCode(b)).join("");
        const p12Der = forge.util.createBuffer(binaryString, "raw");
        const p12Asn1 = forge.asn1.fromDer(p12Der);
        const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, form.senha_certificado);

        let foundCert: any = null;
        for (const safeContent of p12.safeContents) {
          for (const safeBag of safeContent.safeBags) {
            if (safeBag.type === forge.pki.oids.certBag) {
              foundCert = safeBag.cert;
              break;
            }
          }
          if (foundCert) break;
        }

        if (!foundCert) throw new Error("Sem certificado no arquivo.");

        const cnAttr = foundCert.subject.attributes.find((a: any) => a.shortName === "CN");
        const cnValue = cnAttr ? cnAttr.value : "";
        // CN format: "NOME DA EMPRESA:12345678000100" ou "NOME DA EMPRESA"
        const parts = cnValue.split(":");
        const nomeLimpo = parts[0].trim();
        // Armazena apenas dígitos; formatDocumento aplica a máscara correta na exibição
        const cnpjExtraido = parts[1] ? parts[1].trim().replace(/\D/g, "") : "";
        const validadeStr = format(foundCert.validity.notAfter, "yyyy-MM-dd");

        setForm(prev => ({ ...prev, empresa: nomeLimpo, cnpj: cnpjExtraido || prev.cnpj, data_vencimento: validadeStr }));
        setIsReading(false);
        toast({ title: "Certificado lido!", description: "Dados extraídos com sucesso. Revise e salve." });
      } catch {
        setIsReading(false);
        toast({ title: "Falha na leitura", description: "Senha incorreta ou arquivo corrompido.", variant: "destructive" });
      }
    };
    reader.onerror = () => {
      setIsReading(false);
      toast({ title: "Erro de leitura", description: "Ocorreu um erro ao carregar o arquivo.", variant: "destructive" });
    };
    reader.readAsArrayBuffer(fileParaLer);
  };

  const toDate = (s: string) => new Date(s + "T12:00:00");

  const getDiasRestantes = (dataValidade: string) =>
    differenceInDays(toDate(dataValidade), toDate(format(new Date(), "yyyy-MM-dd")));

  const getStatus = (dataValidade: string) => {
    const dias = getDiasRestantes(dataValidade);
    if (dias < 0)   return { label: "Vencido",    color: "text-destructive",  bg: "bg-destructive/10", icon: XCircle,     id: "vencido" };
    if (dias <= 30) return { label: "A expirar",  color: "text-amber-600",    bg: "bg-amber-100",      icon: AlertTriangle, id: "a_expirar" };
    return           { label: "Ativo",            color: "text-green-600",    bg: "bg-green-100",      icon: CheckCircle2, id: "ativo" };
  };

  const certificadosPorBusca = certificados.filter(c => {
    if (!search.trim()) return true;
    const s = search.toLowerCase();
    const digits = search.replace(/\D/g, "");
    return (
      c.empresa.toLowerCase().includes(s) ||
      (c.email_cliente || "").toLowerCase().includes(s) ||
      (digits.length > 0 && ((c as any).cnpj || "").includes(digits)) ||
      formatDocumento((c as any).cnpj || "").includes(s)
    );
  });

  const ativos    = certificadosPorBusca.filter(c => getStatus(c.data_vencimento).id === "ativo").length;
  const aExpirar  = certificadosPorBusca.filter(c => getStatus(c.data_vencimento).id === "a_expirar").length;
  const vencidos  = certificadosPorBusca.filter(c => getStatus(c.data_vencimento).id === "vencido").length;

  const resetDialog = () => {
    setEditingId(null);
    setIsRenovando(false);
    setForm(EMPTY_FORM);
    setFileParaLer(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleEdit = (cert: Certificado) => {
    setEditingId(cert.id);
    setIsRenovando(false);
    setForm({
      empresa:           cert.empresa,
      cnpj:              (cert as any).cnpj || "",
      tipo:              cert.tipo,
      data_vencimento:   cert.data_vencimento,
      senha_certificado: "",
      email_cliente:     cert.email_cliente || "",
    });
    setFileParaLer(null);
    setDialogOpen(true);
  };

  const handleRenovar = (cert: Certificado) => {
    setEditingId(cert.id);
    setIsRenovando(true);
    setForm({
      empresa:           cert.empresa,
      cnpj:              (cert as any).cnpj || "",
      tipo:              cert.tipo,
      data_vencimento:   "",
      senha_certificado: "",
      email_cliente:     cert.email_cliente || "",
    });
    setFileParaLer(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase.from("certificados").delete().eq("id", id);
    if (error) { toast({ title: "Erro", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Removido", description: "Certificado removido com sucesso." });
    loadCertificados();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cnpjNorm = form.cnpj.replace(/\D/g, "");
    // Duplicata: mesmo CNPJ/CPF (nome pode repetir)
    const isDuplicate = cnpjNorm.length > 0 && certificados.some(c => {
      if (c.id === editingId) return false;
      return ((c as any).cnpj || "").replace(/\D/g, "") === cnpjNorm;
    });

    if (isDuplicate) {
      toast({
        title: "Certificado duplicado",
        description: `Já existe um certificado com o CNPJ/CPF ${form.cnpj}. Atualize o existente.`,
        variant: "destructive",
      });
      return;
    }

    // Bloqueia cadastro de certificado já vencido (apenas no novo cadastro, não na edição)
    if (!editingId) {
      const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
      const venc = new Date(form.data_vencimento + "T00:00:00");
      if (venc < hoje) {
        toast({
          title: "Certificado vencido",
          description: "Não é permitido cadastrar um certificado com data de vencimento no passado.",
          variant: "destructive",
        });
        return;
      }
    }

    const payload: Record<string, any> = {
      user_id:         ownerUserId!,
      empresa:         form.empresa.trim(),
      cnpj:            cnpjNorm || null,
      tipo:            form.tipo as "A1" | "A3",
      data_vencimento: form.data_vencimento,
      email_cliente:   form.email_cliente.trim() || null,
    };

    let error;
    if (editingId) {
      ({ error } = await (supabase as any).from("certificados").update(payload).eq("id", editingId));
    } else {
      ({ error } = await (supabase as any).from("certificados").insert(payload));
    }

    if (error) { toast({ title: "Erro ao salvar", description: error.message, variant: "destructive" }); return; }

    // Auto-resolver alertas pendentes deste certificado ao renovar/atualizar
    if (editingId) {
      await supabase.from("alertas")
        .update({ resolvida: true, lida: true })
        .eq("user_id", ownerUserId!)
        .eq("resolvida", false)
        .ilike("titulo", `%${form.empresa.trim()}%`);
    }

    toast({ title: isRenovando ? "Certificado renovado!" : editingId ? "Certificado atualizado!" : "Certificado registrado!" });
    setDialogOpen(false);
    resetDialog();
    loadCertificados();
  };

  const certificadosFiltrados = certificados
    .filter(c => !statusFilter || statusFilter === "todos" || getStatus(c.data_vencimento).id === statusFilter)
    .filter(c => {
      if (!search.trim()) return true;
      const s = search.toLowerCase();
      const digits = search.replace(/\D/g, "");
      return (
        c.empresa.toLowerCase().includes(s) ||
        (c.email_cliente || "").toLowerCase().includes(s) ||
        (digits.length > 0 && ((c as any).cnpj || "").includes(digits)) ||
        // busca pelo CNPJ/CPF formatado também (ex: "11.696" encontra registros)
        formatDocumento((c as any).cnpj || "").includes(s)
      );
    })
    .sort((a, b) => {
      let va: any, vb: any;
      if (sortCol === "empresa") { va = a.empresa.toLowerCase(); vb = b.empresa.toLowerCase(); }
      else if (sortCol === "cnpj") { va = ((a as any).cnpj || "").replace(/\D/g, ""); vb = ((b as any).cnpj || "").replace(/\D/g, ""); }
      else if (sortCol === "tipo") { va = a.tipo; vb = b.tipo; }
      else if (sortCol === "data_vencimento") { va = a.data_vencimento; vb = b.data_vencimento; }
      else if (sortCol === "dias") { va = getDiasRestantes(a.data_vencimento); vb = getDiasRestantes(b.data_vencimento); }
      else if (sortCol === "status") { va = getStatus(a.data_vencimento).id; vb = getStatus(b.data_vencimento).id; }
      if (va < vb) return sortDir === "asc" ? -1 : 1;
      if (va > vb) return sortDir === "asc" ? 1 : -1;
      return 0;
    });

  const handleExportPDF = () => {
    const filtroLabel = statusFilter === "ativo" ? "Ativos" : statusFilter === "a_expirar" ? "A Expirar" : statusFilter === "vencido" ? "Vencidos" : "Todos";
    const rows = certificadosFiltrados.map(cert => {
      const status = getStatus(cert.data_vencimento);
      const dias = getDiasRestantes(cert.data_vencimento);
      const diasStr = dias < 0 ? "Vencido" : `${dias} dias`;
      const diasColor = dias < 0 ? "#dc2626" : dias <= 30 ? "#d97706" : "#16a34a";
      const statusColor = status.id === "ativo" ? "#16a34a" : status.id === "a_expirar" ? "#d97706" : "#dc2626";
      const cnpjFormatado = (cert as any).cnpj ? formatDocumento((cert as any).cnpj) : "—";
      return `<tr>
        <td>${cert.empresa}</td>
        <td style="text-align:center;font-family:monospace">${cnpjFormatado}</td>
        <td style="text-align:center">${cert.tipo}</td>
        <td style="text-align:center">${format(toDate(cert.data_vencimento), "dd/MM/yyyy")}</td>
        <td style="text-align:center;color:${diasColor};font-weight:600">${diasStr}</td>
        <td style="text-align:center;color:${statusColor};font-weight:600">${status.label}</td>
      </tr>`;
    }).join("");

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Certificados Digitais — Diretriz</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Kanit:wght@400;500;600;700&display=swap');
    * { margin:0; padding:0; box-sizing:border-box; }
    body { font-family:'Kanit',Arial,sans-serif; font-size:12px; color:#1a1a1a; padding:28px; }
    .header { display:flex; align-items:center; justify-content:space-between; border-bottom:3px solid #ED3237; padding-bottom:14px; margin-bottom:18px; }
    .brand { display:flex; align-items:center; gap:12px; }
    .brand-name { font-size:24px; font-weight:700; color:#10143D; line-height:1; }
    .brand-sub { font-size:8px; letter-spacing:2.5px; color:#888; margin-top:3px; }
    .report-info { text-align:right; }
    .report-title { font-size:15px; font-weight:600; color:#10143D; margin-bottom:3px; }
    .report-date { font-size:11px; color:#666; }
    .filter-tag { display:inline-block; background:#f3f4f6; border:1px solid #d1d5db; border-radius:4px; padding:3px 10px; font-size:10px; font-weight:600; color:#374151; margin-bottom:14px; }
    .summary { display:flex; gap:14px; margin-bottom:18px; }
    .summary-box { padding:10px 20px; border-radius:8px; text-align:center; min-width:80px; }
    .summary-box .num { font-size:22px; font-weight:700; }
    .summary-box .lbl { font-size:9px; text-transform:uppercase; letter-spacing:1px; margin-top:2px; }
    .box-green { background:#f0fdf4; color:#16a34a; border:1px solid #bbf7d0; }
    .box-amber { background:#fffbeb; color:#d97706; border:1px solid #fde68a; }
    .box-red   { background:#fef2f2; color:#dc2626; border:1px solid #fecaca; }
    table { width:100%; border-collapse:collapse; }
    th { background:#10143D; color:#fff; padding:9px 12px; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:0.5px; }
    td { padding:8px 12px; border-bottom:1px solid #e5e7eb; font-size:11px; }
    tr:nth-child(even) td { background:#f9fafb; }
    .footer { margin-top:28px; padding-top:10px; border-top:1px solid #e5e7eb; font-size:9px; color:#9ca3af; text-align:center; }
    @media print { @page { margin:15mm; } body { padding:0; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      <svg width="44" height="44" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
        <path d="M10 52 L10 18 C10 8 18 0 28 0 L46 0 C56 0 64 8 64 18 L64 44 C64 54 56 62 46 62 L28 62 C18 62 10 54 10 52 Z" fill="#ED3237"/>
        <rect x="4" y="18" width="52" height="7" rx="2" fill="white"/>
        <rect x="4" y="37" width="52" height="7" rx="2" fill="white"/>
      </svg>
      <div>
        <div class="brand-name">Diretriz</div>
        <div class="brand-sub">CONTABILIDADE E CONSULTORIA</div>
      </div>
    </div>
    <div class="report-info">
      <div class="report-title">Relatório de Certificados Digitais</div>
      <div class="report-date">Emitido em ${format(new Date(), "dd/MM/yyyy")} às ${format(new Date(), "HH:mm")}</div>
    </div>
  </div>
  <span class="filter-tag">Filtro: ${filtroLabel} — ${certificadosFiltrados.length} registro(s)</span>
  <div class="summary">
    <div class="summary-box box-green"><div class="num">${ativos}</div><div class="lbl">Ativos</div></div>
    <div class="summary-box box-amber"><div class="num">${aExpirar}</div><div class="lbl">A Expirar</div></div>
    <div class="summary-box box-red"><div class="num">${vencidos}</div><div class="lbl">Vencidos</div></div>
  </div>
  <table>
    <thead><tr>
      <th>Empresa</th>
      <th style="text-align:center">CNPJ / CPF</th>
      <th style="text-align:center">Tipo</th>
      <th style="text-align:center">Vencimento</th>
      <th style="text-align:center">Dias Restantes</th>
      <th style="text-align:center">Status</th>
    </tr></thead>
    <tbody>${rows || '<tr><td colspan="6" style="text-align:center;padding:24px;color:#9ca3af">Nenhum certificado encontrado.</td></tr>'}</tbody>
  </table>
  <div class="footer">© ${new Date().getFullYear()} Diretriz Contabilidade — Todos os direitos reservados</div>
  <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 400); };<\/script>
</body>
</html>`;

    const win = window.open("", "_blank", "width=960,height=720");
    if (!win) {
      toast({ title: "Bloqueado pelo navegador", description: "Permita pop-ups para este site e tente novamente.", variant: "destructive" });
      return;
    }
    win.document.write(html);
    win.document.close();
  };

  const SortHeader = ({ col, children }: { col: SortCol; children: React.ReactNode }) => {
    const active = sortCol === col;
    const Icon = active ? (sortDir === "asc" ? ChevronUp : ChevronDown) : ChevronsUpDown;
    return (
      <button
        type="button"
        onClick={() => handleSort(col)}
        className={`flex items-center gap-1 group select-none whitespace-nowrap ${active ? "text-foreground font-semibold" : "text-muted-foreground hover:text-foreground"}`}
      >
        {children}
        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? "opacity-100" : "opacity-40 group-hover:opacity-70"}`} />
      </button>
    );
  };

  return (
    <div className="space-y-6 animate-in fade-in zoom-in-95 duration-200">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Certificados Digitais</h1>
          <p className="text-muted-foreground">Controle rigoroso dos vencimentos de A1 e A3.</p>
        </div>
        <div className="flex items-center gap-2">
          <ExportButton
            data={certificadosFiltrados}
            filename="certificados_digitais"
            title="Certificados Digitais"
            columns={[
              { header: "Empresa",    value: r => r.empresa, width: 2 },
              { header: "CNPJ/CPF",   value: r => (r as any).cnpj ? formatDocumento((r as any).cnpj) : "—", width: 1.2 },
              { header: "Tipo",       value: r => r.tipo, width: 0.5 },
              { header: "Vencimento", value: r => format(new Date(r.data_vencimento + "T12:00:00"), "dd/MM/yyyy") },
              { header: "E-mail",     value: r => r.email_cliente, width: 1.5 },
            ]}
          />
          <Button variant="outline" onClick={handleExportPDF} disabled={certificadosFiltrados.length === 0}>
            <Printer className="mr-2 h-4 w-4" /> Imprimir / PDF
          </Button>

          <Dialog open={dialogOpen} onOpenChange={open => { if (!open) resetDialog(); setDialogOpen(open); }}>
            <DialogTrigger asChild>
              <Button onClick={resetDialog}>
                <Plus className="mr-2 h-4 w-4" /> Registrar Certificado
              </Button>
            </DialogTrigger>

            <DialogContent className="max-w-md max-h-[90vh] flex flex-col">
              <DialogHeader className="shrink-0">
                <DialogTitle>
                  {isRenovando ? "Renovar Certificado" : editingId ? "Atualizar Certificado" : "Lançar Novo Certificado"}
                </DialogTitle>
              </DialogHeader>

              <form id="cert-form" onSubmit={handleSubmit} className="space-y-4 overflow-y-auto flex-1 pr-1">

                {/* ── Banner de renovação quando editando cert vencido/a expirar ── */}
                {editingId && !isRenovando && (() => {
                  const s = getStatus(form.data_vencimento);
                  if (s.id !== "vencido" && s.id !== "a_expirar") return null;
                  const isVencido = s.id === "vencido";
                  return (
                    <div className={`flex items-center justify-between gap-3 rounded-lg border p-3 ${isVencido ? "bg-destructive/10 border-destructive/30" : "bg-amber-50 border-amber-200"}`}>
                      <div className="flex items-center gap-2 text-sm">
                        {isVencido
                          ? <XCircle className="h-4 w-4 shrink-0 text-destructive" />
                          : <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />}
                        <span className={isVencido ? "text-destructive font-medium" : "text-amber-700 font-medium"}>
                          {isVencido ? "Certificado vencido" : "Certificado a expirar"}
                          {" — deseja instalar o novo certificado?"}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="shrink-0 border-amber-400 text-amber-700 hover:bg-amber-100"
                        onClick={() => {
                          setIsRenovando(true);
                          setForm(prev => ({ ...prev, data_vencimento: "", senha_certificado: "" }));
                          setFileParaLer(null);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                        }}
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                        Renovar
                      </Button>
                    </div>
                  );
                })()}

                {/* ── Modo Renovação: upload do novo certificado ── */}
                {isRenovando && (
                  <>
                    {/* Info empresa atual */}
                    <div className="rounded-lg border bg-muted/20 p-3 space-y-1">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Certificado atual</p>
                      <p className="text-sm font-medium">{form.empresa}</p>
                      <p className="text-xs text-muted-foreground font-mono">{form.cnpj ? formatDocumento(form.cnpj) : "—"}</p>
                    </div>

                    {form.tipo === "A1" ? (
                      <>
                        <div className="space-y-3">
                          <p className="text-sm font-medium text-foreground">Selecione o novo arquivo do certificado:</p>

                          {/* Arquivo */}
                          <div className="space-y-1">
                            <Label className="text-xs">1. Novo arquivo (.pfx / .p12)</Label>
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className={`w-full flex items-center gap-2 px-3 py-3 rounded-lg border-2 border-dashed text-sm transition-colors ${fileParaLer ? "border-green-400 bg-green-50/40 text-green-700" : "border-primary/40 bg-primary/5 text-muted-foreground hover:border-primary/60 hover:bg-primary/10"}`}
                            >
                              <FileKey2 className={`h-5 w-5 shrink-0 ${fileParaLer ? "text-green-600" : "text-primary/60"}`} />
                              <span className="truncate">{fileParaLer ? fileParaLer.name : "Clique para selecionar o arquivo .pfx / .p12"}</span>
                            </button>
                            <input type="file" ref={fileInputRef} className="hidden" accept=".pfx,.p12"
                              onChange={e => {
                                const f = e.target.files?.[0] ?? null;
                                setFileParaLer(f);
                                setForm(prev => ({ ...prev, data_vencimento: "", empresa: prev.empresa, cnpj: prev.cnpj }));
                              }}
                            />
                          </div>

                          {/* Senha */}
                          <div className="space-y-1">
                            <Label className="text-xs">2. Senha do novo certificado</Label>
                            <Input
                              type="password"
                              value={form.senha_certificado}
                              onChange={e => setForm(prev => ({ ...prev, senha_certificado: e.target.value }))}
                              placeholder="Digite a senha do certificado..."
                              disabled={!fileParaLer}
                              className="h-[42px]"
                            />
                          </div>

                          {/* Botão Ler */}
                          <Button
                            type="button"
                            variant="outline"
                            className="w-full"
                            onClick={lerCertificado}
                            disabled={!fileParaLer || !form.senha_certificado || isReading}
                          >
                            <ScanSearch className="mr-2 h-4 w-4" />
                            {isReading ? "Lendo certificado..." : "3. Ler e Extrair Nova Data de Vencimento"}
                          </Button>
                        </div>

                        {/* Dados extraídos do novo certificado */}
                        {form.data_vencimento && (
                          <div className="rounded-lg border border-green-300 bg-green-50 p-3">
                            <p className="text-xs font-semibold text-green-700 uppercase tracking-wide mb-2">✓ Novo certificado lido</p>
                            <div className="grid grid-cols-2 gap-2 text-sm">
                              <div>
                                <span className="text-xs text-muted-foreground block">Empresa</span>
                                <p className="font-medium truncate">{form.empresa}</p>
                              </div>
                              <div>
                                <span className="text-xs text-muted-foreground block">Nova validade</span>
                                <p className="font-semibold text-green-700">{format(new Date(form.data_vencimento + "T12:00:00"), "dd/MM/yyyy")}</p>
                              </div>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      /* A3: renovação manual */
                      <div className="space-y-2">
                        <Label>Nova data de vencimento *</Label>
                        <Input
                          type="date"
                          value={form.data_vencimento}
                          onChange={e => setForm(prev => ({ ...prev, data_vencimento: e.target.value }))}
                          required
                        />
                      </div>
                    )}
                  </>
                )}

                {/* 1. Tipo — oculto em modo renovação */}
                {!isRenovando && (
                <div className="space-y-2">
                  <Label>Tipo de Certificado</Label>
                  <Select
                    value={form.tipo}
                    onValueChange={v => {
                      setForm({ ...EMPTY_FORM, tipo: v, email_cliente: form.email_cliente });
                      setFileParaLer(null);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder="Modelo" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="A1">A1 (Arquivo Digital .pfx/.p12)</SelectItem>
                      <SelectItem value="A3">A3 (Cartão/Token USB)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                )}

                {/* ── A1: upload → senha → ler (somente novo cadastro) ── */}
                {!editingId && !isRenovando && form.tipo === "A1" && (
                  <>
                    {/* Arquivo + Senha lado a lado */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs">1. Arquivo (.pfx/.p12)</Label>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed text-sm transition-colors ${fileParaLer ? "border-green-400 bg-green-50/40 text-green-700" : "border-muted-foreground/30 bg-muted/10 text-muted-foreground hover:border-primary/40"}`}
                        >
                          <FileKey2 className={`h-4 w-4 shrink-0 ${fileParaLer ? "text-green-600" : "opacity-60"}`} />
                          <span className="truncate text-xs">{fileParaLer ? fileParaLer.name : "Selecionar arquivo"}</span>
                        </button>
                        <input type="file" ref={fileInputRef} className="hidden" accept=".pfx,.p12"
                          onChange={e => {
                            const f = e.target.files?.[0] ?? null;
                            setFileParaLer(f);
                            setForm(prev => ({ ...prev, empresa: "", cnpj: "", data_vencimento: "" }));
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">2. Senha do certificado</Label>
                        <Input
                          type="password"
                          value={form.senha_certificado}
                          onChange={e => setForm(prev => ({ ...prev, senha_certificado: e.target.value }))}
                          placeholder="Senha..."
                          disabled={!fileParaLer}
                          className="h-[38px]"
                        />
                      </div>
                    </div>

                    {/* Botão Ler */}
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={lerCertificado}
                      disabled={!fileParaLer || !form.senha_certificado || isReading}
                    >
                      <ScanSearch className="mr-2 h-4 w-4" />
                      {isReading ? "Lendo certificado..." : "3. Ler e Extrair Dados do Certificado"}
                    </Button>

                    {/* Dados extraídos — linha horizontal compacta */}
                    {form.empresa && (
                      <div className="rounded-lg border bg-muted/20 p-3">
                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Dados Extraídos</p>
                        <div className="grid grid-cols-3 gap-2 text-sm">
                          <div>
                            <span className="text-xs text-muted-foreground block">Empresa</span>
                            <p className="font-medium truncate">{form.empresa}</p>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground block">CNPJ / CPF</span>
                            <p className="font-mono text-xs">{form.cnpj ? formatDocumento(form.cnpj) : "—"}</p>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground block">Vencimento</span>
                            <p>{form.data_vencimento ? format(new Date(form.data_vencimento + "T12:00:00"), "dd/MM/yyyy") : "—"}</p>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* ── A3: aviso ── */}
                {!editingId && form.tipo === "A3" && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-muted/30 border text-sm text-muted-foreground">
                    <KeyRound className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>Certificado A3 (Token/Cartão): preencha os dados manualmente abaixo.</span>
                  </div>
                )}

                {/* ── Campos manuais (A3 ou edição normal) ── */}
                {(form.tipo === "A3" || (editingId && !isRenovando)) && (
                  <>
                    <div className="space-y-2">
                      <Label>Nome da Empresa *</Label>
                      <Input
                        value={form.empresa}
                        onChange={e => setForm(prev => ({ ...prev, empresa: e.target.value }))}
                        placeholder="Digite o nome da empresa"
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>CNPJ / CPF</Label>
                      <Input
                        value={formatDocumento(form.cnpj)}
                        onChange={e => setForm(prev => ({ ...prev, cnpj: e.target.value.replace(/\D/g, "").slice(0, 14) }))}
                        placeholder="00.000.000/0000-00 ou 000.000.000-00"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Vencimento *</Label>
                      <Input
                        type="date"
                        value={form.data_vencimento}
                        onChange={e => setForm(prev => ({ ...prev, data_vencimento: e.target.value }))}
                        required
                      />
                    </div>
                  </>
                )}

                {/* CNPJ editável para A1 já lido (caso CN não tenha CNPJ) */}
                {!editingId && form.tipo === "A1" && form.empresa && !form.cnpj && (
                  <div className="space-y-2">
                    <Label>CNPJ / CPF (não encontrado no certificado — opcional)</Label>
                    <Input
                      value={formatDocumento(form.cnpj)}
                      onChange={e => setForm(prev => ({ ...prev, cnpj: e.target.value.replace(/\D/g, "").slice(0, 14) }))}
                      placeholder="00.000.000/0000-00 ou 000.000.000-00"
                    />
                  </div>
                )}

                {/* E-mail */}
                <div className="space-y-2">
                  <Label>E-mail do Cliente (lembretes automáticos)</Label>
                  <Input
                    type="email"
                    value={form.email_cliente}
                    onChange={e => setForm(prev => ({ ...prev, email_cliente: e.target.value }))}
                    placeholder="contato@empresa.com.br"
                  />
                  <p className="text-xs text-muted-foreground">Enviaremos alertas quando faltarem {textoDias(diasAviso)} para o vencimento.</p>
                </div>

              </form>
              <div className="shrink-0 pt-2 border-t">
                <Button
                  type="submit"
                  form="cert-form"
                  className="w-full"
                  disabled={!form.empresa || !form.data_vencimento || isReading}
                >
                  {isRenovando ? "Confirmar Renovação" : editingId ? "Salvar Atualização" : "Confirmar e Salvar Certificado"}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Rastreamento de Notificações por Email */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Mail className="h-4 w-4 text-blue-500" />
            Rastreamento de Notificações por Email
          </CardTitle>
          <FrequenciaAvisos tipo="certificado" />
        </CardHeader>
        <CardContent className="p-0">
          {emailNotificacoes.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-muted-foreground gap-2">
              <Mail className="h-8 w-8 opacity-30" />
              <p className="text-sm">Nenhum email enviado ainda</p>
              <p className="text-xs">Os alertas aparecem aqui assim que forem disparados</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Empresa</TableHead>
                  <TableHead>Aviso</TableHead>
                  <TableHead>Enviado em</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Aberto em</TableHead>
                  <TableHead>Clicou WhatsApp em</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {emailNotificacoes.map((n: any) => {
                  const cert = certificados.find(c => c.id === n.referencia_id);
                  return (
                    <TableRow key={n.id}>
                      <TableCell className="font-medium">{n.destinatario_nome || cert?.empresa || "—"}</TableCell>
                      <TableCell>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${n.dias_aviso <= 7 ? "bg-red-100 text-red-700" : n.dias_aviso <= 15 ? "bg-amber-100 text-amber-700" : "bg-blue-100 text-blue-700"}`}>
                          {n.dias_aviso} dias
                        </span>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {format(new Date(n.enviado_em), "dd/MM/yyyy HH:mm")}
                      </TableCell>
                      <TableCell>
                        {n.status === "clicou" ? (
                          <span className="inline-flex items-center gap-1 text-green-600 text-xs font-medium">
                            <MousePointerClick className="h-3.5 w-3.5" /> WhatsApp
                          </span>
                        ) : n.status === "aberto" ? (
                          <span className="inline-flex items-center gap-1 text-blue-600 text-xs font-medium">
                            <MailOpen className="h-3.5 w-3.5" /> Aberto
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
                            <Clock className="h-3.5 w-3.5" /> Enviado
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {n.aberto_em ? format(new Date(n.aberto_em), "dd/MM HH:mm") : "—"}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {n.clicou_em ? format(new Date(n.clicou_em), "dd/MM HH:mm") : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Filtro rápido */}
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm text-muted-foreground mr-2 font-medium">Filtro Rápido:</span>
        {statusFilter && (
          <Button variant="outline" size="sm" onClick={() => setStatusFilter(null)} className="h-7 text-xs">Exibir Todos</Button>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card onClick={() => setStatusFilter(statusFilter === "ativo" ? null : "ativo")}className={`cursor-pointer transition-all hover:scale-[1.02] ${statusFilter === "ativo" ? "ring-2 ring-green-500 bg-green-50" : "bg-green-50/40 hover:bg-green-50/70"} border-green-200`}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-green-700">Certificados Ativos</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold text-green-700">{ativos}</div></CardContent>
        </Card>
        <Card onClick={() => setStatusFilter(statusFilter === "a_expirar" ? null : "a_expirar")}className={`cursor-pointer transition-all hover:scale-[1.02] ${statusFilter === "a_expirar" ? "ring-2 ring-amber-500 bg-amber-50" : "bg-amber-50/40 hover:bg-amber-50/70"} border-amber-200`}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-amber-800">A Expirar</CardTitle>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold text-amber-700">{aExpirar}</div></CardContent>
        </Card>
        <Card onClick={() => setStatusFilter(statusFilter === "vencido" ? null : "vencido")}className={`cursor-pointer transition-all hover:scale-[1.02] ${statusFilter === "vencido" ? "ring-2 ring-red-500 bg-red-50" : "bg-red-50/40 hover:bg-red-50/70"} border-red-200`}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-destructive">Certificados Vencidos</CardTitle>
            <XCircle className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold text-destructive">{vencidos}</div></CardContent>
        </Card>
      </div>

      {/* Search */}
      <div className="flex flex-col sm:flex-row gap-4 items-center justify-between mt-8 mb-4">
        <div className="relative w-full sm:w-96">
          <Input
            placeholder="Buscar por empresa, CNPJ, CPF ou e-mail..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full"
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="text-sm font-medium text-muted-foreground whitespace-nowrap">Mostrar Status:</span>
          <Select value={statusFilter || "todos"} onValueChange={val => setStatusFilter(val === "todos" ? null : val)}>
            <SelectTrigger className="w-[180px] bg-white"><SelectValue placeholder="Situação" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos os Status</SelectItem>
              <SelectItem value="ativo">Somente Ativos</SelectItem>
              <SelectItem value="a_expirar">A Expirar</SelectItem>
              <SelectItem value="vencido">Vencidos</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Tabela */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead><SortHeader col="empresa">Empresa</SortHeader></TableHead>
                <TableHead><SortHeader col="cnpj">CNPJ / CPF</SortHeader></TableHead>
                <TableHead><SortHeader col="tipo">Tipo</SortHeader></TableHead>
                <TableHead><SortHeader col="data_vencimento">Vencimento</SortHeader></TableHead>
                <TableHead><SortHeader col="dias">Dias Restantes</SortHeader></TableHead>
                <TableHead><SortHeader col="status">Status</SortHeader></TableHead>
                <TableHead>Notificação</TableHead>
                <TableHead className="w-12 text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {certificadosFiltrados.length > 0 ? certificadosFiltrados.map(cert => {
                const status = getStatus(cert.data_vencimento);
                const dias = getDiasRestantes(cert.data_vencimento);
                const Icon = status.icon;
                const cnpj = (cert as any).cnpj;
                return (
                  <TableRow key={cert.id}>
                    <TableCell className="font-medium">{cert.empresa}</TableCell>
                    <TableCell className="font-mono text-sm text-muted-foreground">
                      {cnpj ? formatDocumento(cnpj) : <span className="text-muted-foreground/40">—</span>}
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md border text-xs font-semibold uppercase text-muted-foreground bg-muted/30">
                        {cert.tipo}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {format(toDate(cert.data_vencimento), "dd/MM/yyyy")}
                    </TableCell>
                    <TableCell>
                      <span className={`font-semibold tabular-nums ${dias < 0 ? "text-destructive" : dias <= 10 ? "text-amber-600" : dias <= 30 ? "text-amber-500" : "text-green-600"}`}>
                        {dias < 0 ? "Vencido" : `${dias} dias`}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${status.bg} ${status.color}`}>
                        <Icon className="mr-1.5 h-3.5 w-3.5" />
                        {status.label}
                      </div>
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const notifs = emailNotificacoes.filter(n => n.referencia_id === cert.id);
                        if (notifs.length === 0) return <span className="text-xs text-muted-foreground/40">—</span>;
                        const ultimo = notifs[0];
                        return (
                          <div className="flex flex-col gap-0.5">
                            {ultimo.status === "clicou" ? (
                              <span className="inline-flex items-center gap-1 text-green-600 text-xs font-medium">
                                <MousePointerClick className="h-3 w-3" /> WhatsApp
                              </span>
                            ) : ultimo.status === "aberto" ? (
                              <span className="inline-flex items-center gap-1 text-blue-600 text-xs font-medium">
                                <MailOpen className="h-3 w-3" /> Aberto
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
                                <Mail className="h-3 w-3" /> Enviado
                              </span>
                            )}
                            <span className="text-[10px] text-muted-foreground">{ultimo.dias_aviso} dias — {format(new Date(ultimo.enviado_em), "dd/MM")}</span>
                          </div>
                        );
                      })()}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1 justify-end">
                        <Button variant="ghost" size="icon" title="Rastreamento de notificações" onClick={() => setDrawerCert(cert)}>
                          <Eye className="h-4 w-4 text-blue-500" />
                        </Button>
                        {(status.id === "vencido" || status.id === "a_expirar") && (
                          <Button variant="ghost" size="icon" title="Renovar certificado" onClick={() => handleRenovar(cert)}>
                            <RefreshCw className="h-4 w-4 text-amber-500 hover:text-amber-700" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => handleEdit(cert)}>
                          <Pencil className="h-4 w-4 text-muted-foreground hover:text-primary" />
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="ghost" size="icon">
                              <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Excluir certificado?</AlertDialogTitle>
                              <AlertDialogDescription>
                                Esta ação não pode ser desfeita. O certificado de <strong>{cert.empresa}</strong> será removido permanentemente.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancelar</AlertDialogCancel>
                              <AlertDialogAction onClick={() => handleDelete(cert.id)} className="bg-destructive hover:bg-destructive/90">Excluir</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              }) : (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                    <KeyRound className="mx-auto h-8 w-8 mb-2 opacity-40" />
                    Nenhum certificado registrado no sistema.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Drawer de Rastreamento */}
      <Sheet open={!!drawerCert} onOpenChange={v => !v && setDrawerCert(null)}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          {drawerCert && (() => {
            const notifs = emailNotificacoes
              .filter(n => n.referencia_id === drawerCert.id)
              .sort((a, b) => new Date(a.enviado_em).getTime() - new Date(b.enviado_em).getTime());
            return (
              <>
                <SheetHeader className="mb-4">
                  <SheetTitle className="text-lg">{drawerCert.empresa}</SheetTitle>
                  <p className="text-sm text-muted-foreground">
                    Certificado {drawerCert.tipo} · {(drawerCert as any).cnpj ? formatDocumento((drawerCert as any).cnpj) : "—"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Vencimento: <span className="font-medium">{format(new Date(drawerCert.data_vencimento + "T12:00:00"), "dd/MM/yyyy")}</span>
                  </p>
                </SheetHeader>

                <h3 className="font-semibold text-sm mb-3 flex items-center gap-2">
                  <Mail className="h-4 w-4 text-blue-500" /> Rastreamento de Alertas por Email
                </h3>

                {notifs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-muted-foreground gap-2">
                    <Mail className="h-10 w-10 opacity-20" />
                    <p className="text-sm">Nenhum alerta enviado ainda</p>
                    <p className="text-xs text-center">Os alertas serão disparados automaticamente<br/>{textoDias(diasAviso)} antes do vencimento</p>
                  </div>
                ) : (
                  <div className="relative">
                    <div className="absolute left-4 top-0 bottom-0 w-px bg-border" />
                    <div className="space-y-6 pl-10">
                      {etapasAviso.map(({ etapa: dias, de, ate }) => {
                        const n = notifs.find(x => x.dias_aviso >= de && x.dias_aviso <= ate);
                        return (
                          <div key={dias} className="relative">
                            <div className={`absolute -left-6 w-5 h-5 rounded-full border-2 flex items-center justify-center text-[9px] font-bold
                              ${n ? (n.status === "clicou" ? "bg-green-500 border-green-500 text-white" : n.status === "aberto" ? "bg-blue-500 border-blue-500 text-white" : "bg-primary border-primary text-white") : "bg-muted border-muted-foreground/30 text-muted-foreground"}`}>
                              {dias}d
                            </div>
                            <div className={`rounded-lg border p-3 ${n ? "bg-card" : "bg-muted/30 opacity-50"}`}>
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-xs font-semibold">Alerta de {dias} dias</span>
                                {n ? (
                                  <span className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full
                                    ${n.status === "clicou" ? "bg-green-100 text-green-700" : n.status === "aberto" ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600"}`}>
                                    {n.status === "clicou" ? <><MousePointerClick className="h-3 w-3" /> WhatsApp clicado</> :
                                     n.status === "aberto" ? <><MailOpen className="h-3 w-3" /> Email aberto</> :
                                     <><Mail className="h-3 w-3" /> Enviado</>}
                                  </span>
                                ) : (
                                  <span className="text-xs text-muted-foreground">Não disparado</span>
                                )}
                              </div>
                              {n && (
                                <div className="space-y-1 text-xs text-muted-foreground">
                                  <div className="flex gap-2">
                                    <Mail className="h-3 w-3 mt-0.5 shrink-0" />
                                    <span>Enviado em {format(new Date(n.enviado_em), "dd/MM/yyyy 'às' HH:mm")}</span>
                                  </div>
                                  {(n.email_aberturas?.length > 0) && (
                                    <div className="mt-1 space-y-1 border-l-2 border-blue-200 pl-2">
                                      <span className="text-xs font-medium text-blue-700">Histórico de aberturas ({n.email_aberturas.length}x)</span>
                                      {[...n.email_aberturas].sort((a: any, b: any) => new Date(b.aberto_em).getTime() - new Date(a.aberto_em).getTime()).map((ab: any) => (
                                        <div key={ab.id} className="flex gap-2 text-blue-600">
                                          <MailOpen className="h-3 w-3 mt-0.5 shrink-0" />
                                          <span>{format(new Date(ab.aberto_em), "dd/MM/yyyy 'às' HH:mm")}
                                            {ab.ip_abertura && <> · 📍 {ab.ip_abertura} · {ab.dispositivo || "Desconhecido"}</>}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {n.clicou_em && (
                                    <div className="flex gap-2 text-green-600">
                                      <MousePointerClick className="h-3 w-3 mt-0.5 shrink-0" />
                                      <span>WhatsApp em {format(new Date(n.clicou_em), "dd/MM/yyyy 'às' HH:mm")}</span>
                                    </div>
                                  )}
                                  <div className="flex gap-2">
                                    <Clock className="h-3 w-3 mt-0.5 shrink-0" />
                                    <span>Para: {n.destinatario_email || "—"}</span>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </SheetContent>
      </Sheet>

    </div>
  );
}

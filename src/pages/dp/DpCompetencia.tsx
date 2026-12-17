import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Copy, Download, Eye, Loader2, Lock, Mail, Pencil, Plus, RotateCcw, Send, Trash2, Upload, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CelulaValor } from "@/components/dp/CelulaValor";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { STATUS_FOLHA, competenciaValida, exportarPlanilha, fmtMoeda, gerarTxtDominio, lerRelacao, listaEmails } from "@/lib/dp/folha";
import { buscarContato, salvarContato } from "@/lib/dp/contato";

type Rubrica = { id: string; nome: string; codigo: string; posicao: number };
type Funcionario = { id: string; tipo_calculo: string; codigo: string; nome: string; posicao: number };

export default function DpCompetencia() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user, temModulo, podeExcluir, isAdmin, ownerUserId } = useAuth();
  const key = ["dp-competencia", id];
  const [novaRub, setNovaRub] = useState({ nome: "", codigo: "" });

  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: comp, error } = await db.from("dp_folha_competencias")
        .select("*, empresas(id, razao_social, cnpj, codigo_dominio)").eq("id", id).single();
      if (error) throw error;
      const [{ data: rubricas }, { data: funcionarios }] = await Promise.all([
        db.from("dp_folha_rubricas").select("*").eq("competencia_id", id).order("posicao"),
        db.from("dp_folha_funcionarios").select("*").eq("competencia_id", id).order("posicao"),
      ]);
      const ids = (funcionarios ?? []).map((f) => f.id);
      const { data: lancamentos } = ids.length
        ? await db.from("dp_folha_lancamentos").select("*").in("funcionario_id", ids)
        : { data: [] as { funcionario_id: string; rubrica_id: string; valor: number }[] };
      return { comp, rubricas: (rubricas ?? []) as Rubrica[], funcionarios: (funcionarios ?? []) as Funcionario[], lancamentos: lancamentos ?? [] };
    },
  });
  // Equipe (para o gestor trocar a responsável pela competência)
  const equipe = useQuery({
    queryKey: ["dp-equipe", ownerUserId],
    enabled: isAdmin && !!ownerUserId,
    queryFn: async () => {
      const { data, error } = await db.from("usuarios_perfil").select("user_id, nome, email").eq("escritorio_owner_id", ownerUserId).not("user_id", "is", null).order("nome");
      if (error) throw error;
      return [{ user_id: ownerUserId as string, nome: "Dono do escritório", email: "" }, ...((data ?? []) as { user_id: string; nome: string; email: string }[])];
    },
  });
  // E-mail do responsável pelo arquivo no cliente (por empresa + setor + módulo)
  const compInfo = data?.comp as { empresa_id: string; modulo: string; departamento: string | null } | undefined;
  const contatoKey = ["dp-contato", compInfo?.empresa_id, compInfo?.modulo, compInfo?.departamento ?? ""];
  const contato = useQuery({
    queryKey: contatoKey,
    enabled: !!compInfo,
    queryFn: () => buscarContato(compInfo!),
  });
  const [emailRascunho, setEmailRascunho] = useState<string | null>(null); // null = mostra o cadastrado
  const [salvandoEmail, setSalvandoEmail] = useState(false);
  const [enviandoRelatorio, setEnviandoRelatorio] = useState(false);
  const [importando, setImportando] = useState(false);
  const valores = useMemo(() => new Map((data?.lancamentos ?? []).map((l) => [`${l.funcionario_id}:${l.rubrica_id}`, Number(l.valor)])), [data]);
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (error || !data) return <p className="text-sm text-muted-foreground">Competência não encontrada.</p>;

  const { comp, rubricas, funcionarios } = data;
  const empresa = comp.empresas as { id: string; razao_social: string; cnpj: string; codigo_dominio: string | null };
  const vr = comp.modulo === "vr";
  if (!temModulo(vr ? "dp:vr" : "dp:variaveis")) return <p className="text-sm text-muted-foreground">Você não tem acesso a este módulo.</p>;
  const voltar = vr ? "/dp/vr" : "/dp/variaveis";
  const linkCliente = `${window.location.origin}/folha/${comp.token}`;

  const setStatus = async (status: string) => {
    const patch: Record<string, unknown> = { status };
    if (status === "enviado" || status === "reaberto") { patch.enviado_por = user?.id; patch.enviado_por_email = user?.email ?? null; }
    const { error } = await db.from("dp_folha_competencias").update(patch).eq("id", id);
    if (error) toast.error(error.message);
    refresh();
    qc.invalidateQueries({ queryKey: ["dp-competencias"] });
  };
  const salvar = async (fid: string, rid: string, v: number | null) => {
    const { error } = v === null
      ? await db.from("dp_folha_lancamentos").delete().eq("funcionario_id", fid).eq("rubrica_id", rid)
      : await db.from("dp_folha_lancamentos").upsert({ funcionario_id: fid, rubrica_id: rid, valor: v });
    if (error) toast.error("Não foi possível salvar o valor.");
    refresh();
  };
  const updFunc = async (fid: string, patch: Partial<Funcionario>) => { await db.from("dp_folha_funcionarios").update(patch).eq("id", fid); refresh(); };

  const exportarTxt = () => {
    const r = gerarTxtDominio({ codigoEmpresa: empresa.codigo_dominio ?? "", competencia: comp.competencia, rubricas, funcionarios, valores });
    if (r.problemas.length && !confirm(`Atenção:\n- ${r.problemas.join("\n- ")}\n\nEsses lançamentos ficarão de fora. Gerar mesmo assim?`)) return;
    if (!r.linhas) { toast.error("Nenhum lançamento para exportar."); return; }
    const url = URL.createObjectURL(new Blob([r.texto], { type: "text/plain" }));
    const a = document.createElement("a"); a.href = url; a.download = r.nome; a.click(); URL.revokeObjectURL(url);
    toast.success(`${r.linhas} lançamentos gerados. No Domínio: Utilitários → Importação → de Arquivo Texto → de Lançamentos.`);
  };

  const editarCodigoDominio = async () => {
    const novo = window.prompt("Código da empresa no Domínio", empresa.codigo_dominio ?? "")?.trim();
    if (novo === undefined || novo === (empresa.codigo_dominio ?? "")) return;
    const { error } = await db.from("empresas").update({ codigo_dominio: novo || null }).eq("id", empresa.id);
    if (error) { toast.error(error.message); return; }
    refresh(); qc.invalidateQueries({ queryKey: ["dp-empresas"] });
  };

  const reenviarAvisos = async () => {
    const { data: r, error } = await supabase.functions.invoke("avisar-folha-preenchida", { body: { competencia_id: id, reenviar: true } });
    let msg = (r as { erro?: string } | null)?.erro;
    if (error && !msg) {
      try { msg = (await (error as { context?: Response }).context?.json())?.erro; } catch { /* sem corpo */ }
      msg = msg ?? (/not found|404/i.test(error.message) ? "A função avisar-folha-preenchida não está publicada." : error.message);
    }
    if (msg) toast.error("Aviso não enviado", { description: msg });
    else {
      const res = r as { equipe?: string[]; cliente?: string[]; aviso?: string };
      toast.success("Avisos enviados", { description: [...(res.equipe ?? []), ...(res.cliente ?? [])].join(", ") || undefined });
      if (res.aviso) toast.warning(res.aviso);
    }
    refresh();
  };

  const editarSetor = async () => {
    const novo = window.prompt("Setor / departamento do cliente (deixe vazio para nenhum)", comp.departamento ?? "");
    if (novo === null || novo.trim().toUpperCase() === (comp.departamento ?? "")) return;
    const { error } = await db.from("dp_folha_competencias").update({ departamento: novo }).eq("id", id);
    if (error) { toast.error(error.code === "23505" ? "Já existe essa competência para esse setor." : error.message); return; }
    refresh(); qc.invalidateQueries({ queryKey: ["dp-competencias"] });
  };

  const emailCadastrado = contato.data?.emails ?? "";
  const emailCampo = emailRascunho ?? emailCadastrado;
  const salvarEmail = async () => {
    if (emailCampo.trim() === emailCadastrado) { setEmailRascunho(null); return; }
    setSalvandoEmail(true);
    const erro = await salvarContato(comp, ownerUserId, emailCampo);
    setSalvandoEmail(false);
    if (erro) { toast.error("E-mail não salvo", { description: erro }); return; }
    toast.success(listaEmails(emailCampo).validos.length ? "E-mail do gestor salvo." : "E-mail do gestor removido.");
    setEmailRascunho(null);
    qc.invalidateQueries({ queryKey: ["dp-contato"] });
  };

  /** Acrescenta os funcionários de uma relação do Domínio (PDF/Excel), sem repetir códigos já na planilha. */
  const importarRelacao = async (file: File) => {
    setImportando(true);
    try {
      const { funcionarios: lidos } = await lerRelacao(file);
      if (!lidos.length) { toast.error("Nenhum funcionário encontrado no arquivo", { description: "Use a Relação de Empregados, o Extrato/Folha Mensal ou os Movimentos exportados do Domínio." }); return; }
      const existentes = new Set(funcionarios.map((f) => (f.codigo || "").replace(/^0+/, "")));
      const novos = lidos.filter((f) => !existentes.has(f.codigo.replace(/^0+/, "")));
      if (!novos.length) { toast.info(`Os ${lidos.length} funcionários do arquivo já estão na planilha.`); return; }
      const { error } = await db.from("dp_folha_funcionarios")
        .insert(novos.map((f, i) => ({ competencia_id: id, tipo_calculo: "11", codigo: f.codigo, nome: f.nome, posicao: funcionarios.length + i })));
      if (error) { toast.error("Não foi possível importar", { description: error.message }); return; }
      toast.success(`${novos.length} funcionário(s) importado(s)`, {
        description: lidos.length > novos.length ? `${lidos.length - novos.length} já estavam na planilha.` : undefined,
      });
      refresh();
    } catch (e) {
      toast.error("Não foi possível ler o arquivo", { description: (e as Error).message });
    } finally {
      setImportando(false);
    }
  };

  const planilha = (baixar: boolean) => exportarPlanilha({ codigoEmpresa: empresa.codigo_dominio ?? "", razaoSocial: empresa.razao_social, cnpj: empresa.cnpj ?? "", competencia: comp.competencia, rubricas, funcionarios, valores }, baixar);

  /** Só baixa a planilha. */
  const baixarExcel = () => { planilha(true); };

  /** Variáveis: manda o link "Clique aqui para informar" ao gestor. VR: manda a planilha em anexo. */
  const enviarAoCliente = async () => {
    const destino = contato.data?.emails;
    if (!destino) { toast.error("Cadastre e salve o e-mail do gestor da empresa no quadro abaixo antes de enviar."); return; }
    if (emailCampo.trim() !== emailCadastrado) { toast.error("Salve o e-mail alterado antes de enviar."); return; }
    if (!funcionarios.length) { toast.error("A planilha está sem funcionários."); return; }
    if (!vr && comp.status === "preenchido") { toast.error("O cliente já confirmou esta competência. Clique em “Reabrir para o cliente” antes de enviar de novo."); return; }
    const reenvio = comp.relatorio_enviado_em ? `\n\nJá foi enviado em ${new Date(comp.relatorio_enviado_em).toLocaleString("pt-BR")}. Enviar de novo?` : "";
    const oque = vr ? "a planilha de VR" : "o link para informar as variáveis";
    if (!window.confirm(`Enviar ${oque} de ${comp.competencia} para ${destino}?${reenvio}`)) return;
    const arquivo = vr ? planilha(false) : null; // Variáveis vai como link, sem anexo
    setEnviandoRelatorio(true);
    try {
      const { data: r, error } = await supabase.functions.invoke("enviar-relatorio-folha", {
        body: arquivo ? { competencia_id: id, arquivo_base64: arquivo.base64, nome_arquivo: arquivo.nome } : { competencia_id: id },
      });
      let msg = (r as { erro?: string } | null)?.erro;
      if (error && !msg) {
        try { msg = (await (error as { context?: Response }).context?.json())?.erro; } catch { /* sem corpo */ }
        msg = msg ?? (/not found|404/i.test(error.message) ? "A função enviar-relatorio-folha não está publicada." : error.message);
      }
      const enviados = (r as { enviados?: string[] } | null)?.enviados ?? [];
      if (msg) toast.error("O e-mail não foi enviado", { description: msg });
      else if (enviados.length) {
        toast.success(vr ? "Planilha enviada ao cliente" : "Link enviado ao gestor da empresa", { description: enviados.join(", ") });
        qc.invalidateQueries({ queryKey: ["dp-competencias"] });
      }
      else toast.error("Nenhum e-mail válido cadastrado para esta empresa e setor.");
    } finally {
      setEnviandoRelatorio(false);
      refresh();
    }
  };

  const trocarResponsavel = async (uid: string) => {
    if (uid === comp.criado_por) return;
    const { error } = await db.from("dp_folha_competencias").update({ criado_por: uid }).eq("id", id);
    if (error) { toast.error(error.message); return; }
    toast.success("Responsável alterada.");
    refresh(); qc.invalidateQueries({ queryKey: ["dp-competencias"] });
  };

  const editarCompetencia = async () => {
    const nova = window.prompt("Nova competência (MM/AAAA)", comp.competencia)?.trim();
    if (!nova || nova === comp.competencia) return;
    if (!competenciaValida(nova)) { toast.error("Use o formato MM/AAAA."); return; }
    const { error } = await db.from("dp_folha_competencias").update({ competencia: nova }).eq("id", id);
    if (error) { toast.error(error.code === "23505" ? "Essa competência já existe para a empresa." : error.message); return; }
    refresh(); qc.invalidateQueries({ queryKey: ["dp-competencias"] });
  };

  return (
    <div className="space-y-6">
      <Link to={voltar} className="inline-flex items-center text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="mr-1 h-4 w-4" />Voltar para {vr ? "VR" : "Variáveis da Folha"}</Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">{empresa.razao_social}</h1>
          <p className="text-sm text-muted-foreground">
            CNPJ {empresa.cnpj || "—"} · Cód. Domínio{" "}
            <button type="button" className="font-medium text-foreground underline-offset-2 hover:underline" onClick={editarCodigoDominio}>{empresa.codigo_dominio || "definir"}</button>
            {" "}· Competência <b className="text-foreground">{comp.competencia}</b>
            <button type="button" title="Editar competência" className="ml-1 inline-flex align-middle text-muted-foreground hover:text-primary" onClick={editarCompetencia}><Pencil className="h-3.5 w-3.5" /></button>
            {" "}· Setor{" "}
            <button type="button" className="font-medium text-foreground underline-offset-2 hover:underline" onClick={editarSetor}>{comp.departamento || "nenhum"}</button>
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Responsável pela criação:</span>
            {isAdmin && equipe.data ? (
              <Select value={comp.criado_por ?? ""} onValueChange={trocarResponsavel}>
                <SelectTrigger className="h-7 w-72 text-xs" aria-label="Responsável pela criação"><SelectValue placeholder="Sem responsável" /></SelectTrigger>
                <SelectContent>
                  {equipe.data.map((m) => <SelectItem key={m.user_id} value={m.user_id}>{m.nome}{m.email ? ` · ${m.email}` : ""}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <b className="text-foreground">{comp.criado_por_email || "—"}</b>
            )}
            {!vr && <span>(recebe o e-mail quando o gestor confirmar)</span>}
          </div>
          {!vr && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="outline" className={STATUS_FOLHA[comp.status]?.cls}>{STATUS_FOLHA[comp.status]?.label ?? comp.status}</Badge>
              {comp.submitted_at && <span>Confirmado pelo cliente em {new Date(comp.submitted_at).toLocaleString("pt-BR")}</span>}
              {comp.enviado_por_email && <span>· Enviado por {comp.enviado_por_email}</span>}
            </div>
          )}
          {!vr && comp.submitted_at && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Mail className="h-3.5 w-3.5 text-muted-foreground" />
              <span className={comp.aviso_preenchido_em ? "text-emerald-700" : "text-muted-foreground"}>
                Equipe {comp.aviso_preenchido_em ? `avisada em ${new Date(comp.aviso_preenchido_em).toLocaleString("pt-BR")}` : "não avisada"}
              </span>
              <span className={comp.cliente_aviso_em ? "text-emerald-700" : "text-muted-foreground"}>
                · Cliente {comp.cliente_aviso_em ? `recebeu comprovante${comp.cliente_email ? ` (${comp.cliente_email})` : ""}` : "sem comprovante"}
              </span>
              {comp.aviso_erro && <span className="text-destructive">· Erro: {comp.aviso_erro}</span>}
              <Button size="sm" variant="link" className="h-auto p-0 text-xs" onClick={reenviarAvisos}>Reenviar avisos</Button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {!vr && (
            <>
              <Button variant="outline" onClick={() => window.open(linkCliente, "_blank", "noopener")}><Eye className="mr-2 h-4 w-4" />Visão do cliente</Button>
              <Button onClick={async () => {
                await navigator.clipboard.writeText(linkCliente);
                if (comp.status === "rascunho") await setStatus("enviado");
                toast.success("Link copiado! Envie para o cliente preencher.");
              }}><Copy className="mr-2 h-4 w-4" />Copiar link do cliente</Button>
              {comp.status === "preenchido" ? (
                <Button variant="outline" onClick={() => setStatus("reaberto")}><RotateCcw className="mr-2 h-4 w-4" />Reabrir para o cliente</Button>
              ) : comp.status !== "rascunho" ? (
                <Button variant="outline" onClick={() => setStatus("preenchido")}><Lock className="mr-2 h-4 w-4" />Travar</Button>
              ) : null}
            </>
          )}
          <Button variant="outline" onClick={baixarExcel}><Download className="mr-2 h-4 w-4" />Excel</Button>
          <Button onClick={enviarAoCliente} disabled={enviandoRelatorio}
            title={contato.data?.emails ? `Envia ${vr ? "a planilha" : "o link para informar"} para ${contato.data.emails}` : "Cadastre o e-mail do gestor da empresa abaixo"}>
            {enviandoRelatorio ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}Enviar ao cliente
          </Button>
          <Button variant="outline" onClick={exportarTxt}><Download className="mr-2 h-4 w-4" />TXT Domínio</Button>
          {podeExcluir && (
            <Button variant="ghost" size="icon" title="Excluir competência" onClick={async () => {
              if (!confirm("Excluir esta competência e todos os valores?")) return;
              await db.from("dp_folha_competencias").delete().eq("id", id);
              qc.invalidateQueries({ queryKey: ["dp-competencias"] });
              navigate(voltar);
            }}><Trash2 className="h-4 w-4" /></Button>
          )}
        </div>
      </div>

      <Card className="border-primary/30 bg-primary/5">
        <CardContent className="space-y-2 p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Mail className="h-4 w-4 text-primary" />E-mail do gestor da empresa</h2>
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); salvarEmail(); }}>
            <Input className="h-9 max-w-md flex-1 bg-background" type="text" inputMode="email" placeholder="gestor@empresa.com.br"
              value={emailCampo} disabled={contato.isLoading} onChange={(e) => setEmailRascunho(e.target.value)} />
            <Button type="submit" size="sm" disabled={salvandoEmail || contato.isLoading || emailCampo.trim() === emailCadastrado}>
              {salvandoEmail && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar e-mail
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">
            {vr ? (
              <>O botão <b>Enviar ao cliente</b> manda a planilha em anexo para este e-mail (o <b>Excel</b> só baixa).</>
            ) : (
              <>O botão <b>Enviar ao cliente</b> manda para este e-mail o link <b>“Clique aqui para informar”</b>. O gestor preenche e confirma, e{" "}
                <b>{comp.criado_por_email || "o responsável pela criação"}</b> recebe o e-mail de que a informação foi validada. O <b>Excel</b> só baixa a planilha.</>
            )}{" "}
            Vale para todas as competências de {empresa.razao_social}{comp.departamento ? ` (setor ${comp.departamento})` : ""}. Separe vários com vírgula.
          </p>
          {comp.relatorio_enviado_em && (
            <p className="text-xs text-emerald-700">
              Último envio em {new Date(comp.relatorio_enviado_em).toLocaleString("pt-BR")}{comp.relatorio_enviado_para ? ` para ${comp.relatorio_enviado_para}` : ""}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Rubricas (colunas)</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {rubricas.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-sm">
                {r.nome} <span className="text-muted-foreground">{r.codigo}</span>
                <button className="ml-1 hover:text-destructive" title="Remover rubrica" onClick={async () => {
                  if (confirm(`Remover ${r.nome}? Os valores dessa coluna serão apagados.`)) { await db.from("dp_folha_rubricas").delete().eq("id", r.id); refresh(); }
                }}><X className="h-3.5 w-3.5" /></button>
              </span>
            ))}
            <form className="flex gap-1" onSubmit={async (e) => {
              e.preventDefault();
              if (!novaRub.nome.trim()) return;
              await db.from("dp_folha_rubricas").insert({ ...novaRub, competencia_id: id, posicao: rubricas.length });
              setNovaRub({ nome: "", codigo: "" }); refresh();
            }}>
              <Input className="h-8 w-44" placeholder="Nome (ex.: COMISSÃO)" value={novaRub.nome} onChange={(e) => setNovaRub({ ...novaRub, nome: e.target.value.toUpperCase() })} />
              <Input className="h-8 w-20" placeholder="Cód." value={novaRub.codigo} onChange={(e) => setNovaRub({ ...novaRub, codigo: e.target.value })} />
              <Button size="sm" variant="outline" title="Adicionar rubrica"><Plus className="h-4 w-4" /></Button>
            </form>
          </div>
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#10143D] text-white">
              <tr>
                <th className="px-2 py-2 text-left font-medium">Tipo</th>
                <th className="px-2 py-2 text-left font-medium">Código</th>
                <th className="px-2 py-2 text-left font-medium">Colaborador</th>
                {rubricas.map((r) => <th key={r.id} className="min-w-32 px-2 py-2 text-right font-medium">{r.nome}<div className="text-xs opacity-70">{r.codigo}</div></th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {funcionarios.map((f) => (
                <tr key={f.id} className="border-t">
                  <td className="w-16 p-1"><Input className="h-8" defaultValue={f.tipo_calculo} onBlur={(e) => e.target.value !== f.tipo_calculo && updFunc(f.id, { tipo_calculo: e.target.value })} /></td>
                  <td className="w-24 p-1"><Input className="h-8" defaultValue={f.codigo} onBlur={(e) => e.target.value !== f.codigo && updFunc(f.id, { codigo: e.target.value })} /></td>
                  <td className="min-w-64 p-1"><Input className="h-8" defaultValue={f.nome} onBlur={(e) => e.target.value !== f.nome && updFunc(f.id, { nome: e.target.value.toUpperCase() })} /></td>
                  {rubricas.map((r) => <td key={r.id} className="p-1"><CelulaValor value={valores.get(`${f.id}:${r.id}`)} onCommit={(v) => salvar(f.id, r.id, v)} /></td>)}
                  <td className="p-1">
                    <Button size="icon" variant="ghost" title="Remover funcionário" onClick={async () => {
                      if (confirm(`Remover ${f.nome}?`)) { await db.from("dp_folha_funcionarios").delete().eq("id", f.id); refresh(); }
                    }}><Trash2 className="h-4 w-4" /></Button>
                  </td>
                </tr>
              ))}
              {funcionarios.length === 0 && (
                <tr><td colSpan={rubricas.length + 4} className="p-8 text-center text-muted-foreground">Nenhum funcionário. Use “Importar funcionários do Domínio” abaixo ou adicione um a um.</td></tr>
              )}
            </tbody>
            <tfoot className="border-t-2 bg-muted font-semibold">
              <tr>
                <td className="px-2 py-2" colSpan={3}>TOTAL · {funcionarios.length} funcionários</td>
                {rubricas.map((r) => <td key={r.id} className="px-2 py-2 text-right tabular-nums">{fmtMoeda(funcionarios.reduce((s, f) => s + (valores.get(`${f.id}:${r.id}`) ?? 0), 0))}</td>)}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t p-3">
          <Button size="sm" variant="outline" onClick={async () => {
            await db.from("dp_folha_funcionarios").insert({ competencia_id: id, nome: "NOVO FUNCIONÁRIO", posicao: funcionarios.length });
            refresh();
          }}><Plus className="mr-1 h-4 w-4" />Adicionar funcionário</Button>
          <Button size="sm" variant="outline" asChild disabled={importando}>
            <label className="cursor-pointer" title="Relação de Empregados, Extrato/Folha Mensal ou Movimentos do Domínio (PDF ou Excel)">
              {importando ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Importar funcionários do Domínio
              <input type="file" className="hidden" accept=".pdf,application/pdf,.xls,.xlsx,.csv" disabled={importando}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importarRelacao(f); }} />
            </label>
          </Button>
        </div>
      </Card>
    </div>
  );
}

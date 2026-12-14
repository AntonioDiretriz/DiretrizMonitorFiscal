import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Users, Trash2, Pencil, KeyRound, Eye, EyeOff, ShieldCheck, Mail, Copy } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import type { Tables } from "@/integrations/supabase/types";
import { MODULES, ALL_MODULE_IDS, type ModuleId, alternarModulo, alternarSubmodulo, expandirModulos } from "@/lib/modules";

type UsuarioPerfil = Tables<"usuarios_perfil">;
type Departamento = Tables<"departamentos">;

const PAPEL_ROTINAS_OPTIONS = [
  { value: "gerente",     label: "Gerente"     },
  { value: "operacional", label: "Operacional" },
];

const TODOS_DEPARTAMENTOS = ["Fiscal", "Contábil", "DP", "Gestão", "Legalização", "Financeiro"];

const EMPTY_FORM = {
  nome: "", email: "", cpf: "",
  senha: "", confirmar_senha: "",
  is_admin: false,
  pode_incluir: false, pode_editar: false, pode_excluir: false,
  modulos: [] as ModuleId[],
  papel_rotinas: "",
  departamento_id: "",
  departamentos: [] as string[],
};

/** Chama a função que cria o login ou troca a senha, devolvendo o motivo real do erro. */
async function gerenciarMembro(body: Record<string, unknown>): Promise<{ erro?: string; emailEnviado?: boolean; link?: string }> {
  const { data, error } = await supabase.functions.invoke("manage-team-member", { body });
  if (!error) return { erro: data?.error, emailEnviado: data?.email_enviado, link: data?.link };
  let erro = error.message;
  try { erro = (await (error as { context?: Response }).context?.json())?.error ?? erro; } catch { /* resposta sem corpo */ }
  return { erro };
}
const avisoEmail = (enviado?: boolean) => enviado
  ? "A senha foi enviada por e-mail."
  : "O e-mail não foi enviado. Passe a senha diretamente para a pessoa.";

export default function Usuarios() {
  const { user, ownerUserId } = useAuth();
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [usuarios, setUsuarios] = useState<UsuarioPerfil[]>([]);
  const [departamentosDisponiveis, setDepartamentosDisponiveis] = useState<Departamento[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [showSenha, setShowSenha] = useState(false);
  const [activeTab, setActiveTab] = useState("dados");

  // Módulos visíveis como abas = admin → todos; senão → somente os selecionados
  const visibleModuleTabs = form.is_admin
    ? MODULES
    : MODULES.filter(m => form.modulos.includes(m.id));

  const loadUsuarios = useCallback(async () => {
    if (!user) return;
    
    // Carregar departamentos
    const { data: deptData } = await supabase
      .from("departamentos")
      .select("*")
      .eq("user_id", ownerUserId ?? user.id)
      .eq("ativo", true)
      .order("nome");
    setDepartamentosDisponiveis(deptData || []);

    const { data } = await supabase
      .from("usuarios_perfil")
      .select("*")
      .eq("escritorio_owner_id", ownerUserId ?? user.id)
      .order("nome");
    setUsuarios(data || []);
  }, [user, ownerUserId]);

  useEffect(() => { loadUsuarios(); }, [loadUsuarios]);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setActiveTab("dados");
    setShowSenha(false);
  };

  const handleCpfChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let v = e.target.value.replace(/\D/g, "").slice(0, 11);
    v = v.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
    setForm(p => ({ ...p, cpf: v }));
  };

  const toggleModulo = (id: ModuleId) => {
    setForm(p => {
      return { ...p, modulos: alternarModulo(p.modulos, id) };
    });
    // Se estava na aba deste módulo e ele foi desmarcado, volta para "acesso"
    if (activeTab === id && form.modulos.includes(id)) {
      setActiveTab("acesso");
    }
  };

  const handleEdit = (u: UsuarioPerfil) => {
    setEditingId(u.id);
    setForm({
      nome: u.nome, email: u.email, cpf: u.cpf || "",
      senha: "", confirmar_senha: "",
      is_admin: u.is_admin,
      pode_incluir: u.pode_incluir, pode_editar: u.pode_editar, pode_excluir: u.pode_excluir,
      modulos: expandirModulos((u.modulos ?? []) as ModuleId[]),
      papel_rotinas: (u as any).papel_rotinas ?? "",
      departamento_id: u.departamento_id ?? "",
      departamentos: (u as any).departamentos ?? [],
    });
    setActiveTab("dados");
    setDialogOpen(true);
  };

  /** Convite enviado; se o e-mail falhar, mostra o link para o gestor copiar e repassar. */
  const avisarConvite = (email: string, r: { emailEnviado?: boolean; link?: string }) => {
    if (r.emailEnviado) { toast({ title: "Convite enviado!", description: `${email} recebeu o link para criar a senha.` }); return; }
    toast({
      title: "O e-mail não foi enviado",
      description: "Copie o link e mande direto para a pessoa. Ele vale por pouco tempo.",
      action: r.link ? <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(r.link!)}><Copy className="mr-1 h-3 w-3" />Copiar link</Button> : undefined,
      duration: 60000,
    });
  };

  const enviarLink = async (u: UsuarioPerfil) => {
    if (!window.confirm(`Enviar para ${u.email} o link para criar a senha? A senha atual continua valendo até ser trocada.`)) return;
    const r = await gerenciarMembro(u.user_id
      ? { action: "send_link", member_auth_id: u.user_id }
      : { action: "create", perfil_id: u.id, email: u.email, nome: u.nome });
    if (r.erro) { toast({ title: "Não foi possível enviar", description: r.erro, variant: "destructive" }); return; }
    avisarConvite(u.email, r);
    if (!u.user_id) loadUsuarios();
  };

  const handleDelete = async (id: string, authUserId?: string | null) => {
    if (authUserId) {
      await supabase.functions.invoke("manage-team-member", {
        body: { action: "delete", member_auth_id: authUserId },
      });
    }
    const { error } = await supabase.from("usuarios_perfil").delete().eq("id", id);
    if (error) { toast({ title: "Erro", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Usuário removido da equipe" });
    loadUsuarios();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!form.email.toLowerCase().endsWith("@diretriz.cnt.br")) {
      setActiveTab("dados");
      toast({ title: "Domínio não permitido", description: "Somente @diretriz.cnt.br", variant: "destructive" });
      return;
    }
    if (usuarios.some(u => u.email.toLowerCase() === form.email.toLowerCase() && u.id !== editingId)) {
      setActiveTab("dados");
      toast({ title: "E-mail duplicado", description: "Esta pessoa já está na equipe. Edite o cadastro dela pelo lápis.", variant: "destructive" });
      return;
    }
    if (!editingId) {
      // A lista da tela pode estar desatualizada: confere no banco antes de criar
      const { data: existe } = await supabase.from("usuarios_perfil").select("id").ilike("email", form.email.trim()).limit(1);
      if (existe?.length) {
        setActiveTab("dados");
        toast({ title: "E-mail duplicado", description: "Esta pessoa já está na equipe. Edite o cadastro dela pelo lápis.", variant: "destructive" });
        loadUsuarios();
        return;
      }
    }
    const cpfDigits = form.cpf.replace(/\D/g, "");
    if (cpfDigits && usuarios.some(u => u.cpf?.replace(/\D/g, "") === cpfDigits && u.id !== editingId)) {
      setActiveTab("dados");
      toast({ title: "CPF duplicado", variant: "destructive" });
      return;
    }
    if (form.senha && form.senha.length < 6) {
      setActiveTab("dados");
      toast({ title: "Senha muito curta", description: "Mínimo 6 caracteres.", variant: "destructive" });
      return;
    }
    if (form.senha && form.senha !== form.confirmar_senha) {
      setActiveTab("dados");
      toast({ title: "Senhas não conferem", variant: "destructive" });
      return;
    }

    const payload = {
      escritorio_owner_id: ownerUserId ?? user!.id,
      nome:         form.nome.trim(),
      email:        form.email.trim().toLowerCase(),
      cpf:          form.cpf || null,
      is_admin:     form.is_admin,
      pode_incluir: form.is_admin ? true : form.pode_incluir,
      pode_editar:  form.is_admin ? true : form.pode_editar,
      pode_excluir: form.is_admin ? true : form.pode_excluir,
      modulos:      form.is_admin ? ALL_MODULE_IDS : form.modulos,
      papel_rotinas: form.papel_rotinas,
      departamento_id: form.departamento_id || null,
      departamentos: form.departamentos,
    };

    let error: { message: string } | null;

    const tryFallback = async (op: "insert" | "update") => {
      if (error!.message.includes("departamento_id")) {
        toast({ title: "O departamento não foi salvo", description: "Falta rodar no Supabase o SQL que cria o campo de departamento do funcionário.", variant: "destructive" });
      }
      // Remove campos que podem não existir ainda na tabela
      const { modulos: _m, papel_rotinas: _p, departamentos: _d, departamento_id: _di, ...base } = payload;
      let fb: any = base;
      if (!error!.message.includes("modulos")) fb = { ...fb, modulos: payload.modulos };
      if (!error!.message.includes("papel_rotinas")) fb = { ...fb, papel_rotinas: payload.papel_rotinas };
      if (!error!.message.includes("departamentos")) fb = { ...fb, departamentos: payload.departamentos };
      if (!error!.message.includes("departamento_id")) fb = { ...fb, departamento_id: payload.departamento_id };
      if (op === "update") {
        ({ error } = await supabase.from("usuarios_perfil").update(fb).eq("id", editingId!));
      } else {
        ({ error } = await supabase.from("usuarios_perfil").insert(fb));
      }
    };

    const needsFallback = (msg: string) =>
      msg.includes("modulos") || msg.includes("papel_rotinas") || msg.includes("departamentos") || msg.includes("departamento_id");

    if (editingId) {
      ({ error } = await supabase.from("usuarios_perfil").update(payload).eq("id", editingId));
      if (error?.message && needsFallback(error.message)) await tryFallback("update");
      if (error) { toast({ title: "Erro ao salvar", description: error.message, variant: "destructive" }); return; }

      if (form.senha) {
        const authUserId = usuarios.find(u => u.id === editingId)?.user_id;
        // Membro que ficou sem login: a senha informada cria o acesso
        const r = await gerenciarMembro(authUserId
          ? { action: "update_password", member_auth_id: authUserId, password: form.senha }
          : { action: "create", perfil_id: editingId, email: payload.email, password: form.senha, nome: payload.nome });
        if (r.erro) toast({ title: authUserId ? "Perfil salvo, mas a senha não mudou" : "Perfil salvo, mas o acesso não foi criado", description: r.erro, variant: "destructive" });
        else toast({ title: authUserId ? "Permissões e senha atualizadas!" : "Acesso criado!", description: avisoEmail(r.emailEnviado) });
      } else {
        toast({ title: "Permissões atualizadas!" });
      }
    } else {
      const { data: created, error: insertErr } = await supabase.from("usuarios_perfil").insert(payload).select("id").single();
      error = insertErr;
      if (error?.message && needsFallback(error.message)) await tryFallback("insert");
      if (error) { toast({ title: "Erro ao salvar", description: error.message, variant: "destructive" }); return; }

      const r = await gerenciarMembro({ action: "create", perfil_id: created?.id, email: payload.email, password: form.senha || undefined, nome: payload.nome });
      if (r.erro) {
        // Sem login o cadastro não serve para nada e vira duplicidade: desfaz
        if (created?.id) await supabase.from("usuarios_perfil").delete().eq("id", created.id).is("user_id", null);
        toast({ title: "Membro não cadastrado", description: r.erro, variant: "destructive" });
        return;
      }
      else if (form.senha) toast({ title: "Membro adicionado!", description: avisoEmail(r.emailEnviado) });
      else avisarConvite(payload.email, r);
    }

    setDialogOpen(false);
    resetForm();
    loadUsuarios();
  };

  const moduloLabel = (u: UsuarioPerfil) => {
    if (u.is_admin) return null;
    const mods = (u.modulos ?? []) as ModuleId[];
    if (mods.length === 0) return <span className="text-muted-foreground italic text-xs">Nenhum</span>;
    if (mods.length === ALL_MODULE_IDS.length) return <span className="text-xs text-green-700 font-medium">Todos</span>;
    return (
      <div className="flex flex-wrap gap-1">
        {mods.map(id => {
          const m = MODULES.find(x => x.id === id);
          return m ? <Badge key={id} variant="outline" className="text-[10px] py-0">{m.label}</Badge> : null;
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6 animate-in fade-in zoom-in-95 duration-200">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Equipe e Permissões</h1>
          <p className="text-muted-foreground">Gerencie os membros da equipe, seus acessos e módulos disponíveis.</p>
        </div>

        <Dialog open={dialogOpen} onOpenChange={open => { if (!open) { setEditingId(null); resetForm(); } setDialogOpen(open); }}>
          <DialogTrigger asChild>
            <Button onClick={() => { setEditingId(null); resetForm(); }}>
              <Plus className="mr-2 h-4 w-4" /> Novo Membro
            </Button>
          </DialogTrigger>

          <DialogContent
            style={{ maxWidth: "min(900px, 95vw)", maxHeight: "92vh" }}
            className="overflow-y-auto"
          >
            <DialogHeader>
              <DialogTitle>{editingId ? "Editar Membro" : "Cadastrar na Equipe"}</DialogTitle>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* ── Tabs: Dados | Acesso | [módulo por módulo selecionado] ── */}
              <Tabs value={activeTab} onValueChange={setActiveTab}>

                {/* TabsList com quebra de linha — usa style inline para sobrepor inline-flex do shadcn */}
                <TabsList
                  style={{ display: "flex", flexWrap: "wrap", height: "auto" }}
                  className="gap-1 p-1 rounded-lg w-full"
                >
                  <TabsTrigger value="dados" className="text-xs px-3 h-8">Dados</TabsTrigger>
                  <TabsTrigger value="acesso" className="text-xs px-3 h-8 flex items-center gap-1">
                    <ShieldCheck className="h-3 w-3" />Acesso
                  </TabsTrigger>
                  {visibleModuleTabs.map(m => (
                    <TabsTrigger key={m.id} value={m.id} className="text-xs px-3 h-8 flex items-center gap-1">
                      <m.icon className="h-3 w-3" />
                      {m.label}
                    </TabsTrigger>
                  ))}
                </TabsList>

                {/* ── Aba: Dados ── */}
                <TabsContent value="dados" className="space-y-4 pt-2">
                  <div className="space-y-2">
                    <Label>Nome *</Label>
                    <Input value={form.nome} onChange={e => setForm(p => ({ ...p, nome: e.target.value }))} placeholder="Fulano da Silva" required />
                  </div>
                  <div className="space-y-2">
                    <Label>E-mail *</Label>
                    <Input type="email" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))} placeholder="usuario@diretriz.cnt.br" required />
                    <p className="text-xs text-muted-foreground">Somente <strong>@diretriz.cnt.br</strong></p>
                  </div>
                  <div className="space-y-2">
                    <Label>CPF</Label>
                    <Input value={form.cpf} onChange={handleCpfChange} placeholder="000.000.000-00" />
                  </div>
                  <div className="space-y-2">
                    <Label>Departamento Principal (Opcional)</Label>
                    <Select
                      value={form.departamento_id || "none"}
                      onValueChange={(val) => {
                        const dept = departamentosDisponiveis.find(d => d.id === val);
                        // Soma os módulos padrão do departamento aos já marcados (não apaga nenhum)
                        setForm(p => ({
                          ...p,
                          departamento_id: val === "none" ? "" : val,
                          modulos: dept ? expandirModulos([...new Set([...p.modulos, ...((dept.modulos_padrao ?? []) as ModuleId[])])]) : p.modulos
                        }));
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione um departamento..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Nenhum</SelectItem>
                        {departamentosDisponiveis.map(d => (
                          <SelectItem key={d.id} value={d.id}>{d.nome}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground mt-1">Ao selecionar, os módulos padrão do departamento são acrescentados na aba Acesso.</p>
                  </div>

                  <div className="border-t pt-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-primary" />
                      <h4 className="font-semibold text-sm">{editingId ? "Alterar Senha (opcional)" : "Senha de Acesso (opcional)"}</h4>
                    </div>
                    <p className="text-xs text-muted-foreground">{editingId ? "Deixe em branco para manter a senha atual." : "Deixe em branco: a pessoa recebe um e-mail com o link para criar a própria senha."}</p>
                    <div className="space-y-2">
                      <Label>{editingId ? "Nova Senha" : "Senha"}</Label>
                      <div className="relative">
                        <Input
                          type={showSenha ? "text" : "password"}
                          value={form.senha}
                          onChange={e => setForm(p => ({ ...p, senha: e.target.value }))}
                          placeholder="Mínimo 6 caracteres"
                          className="pr-10"
                        />
                        <button type="button" tabIndex={-1}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                          onClick={() => setShowSenha(s => !s)}>
                          {showSenha ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                    {form.senha && (
                      <div className="space-y-2">
                        <Label>Confirmar Senha *</Label>
                        <Input
                          type={showSenha ? "text" : "password"}
                          value={form.confirmar_senha}
                          onChange={e => setForm(p => ({ ...p, confirmar_senha: e.target.value }))}
                          placeholder="Repita a senha"
                          required
                        />
                      </div>
                    )}
                  </div>
                </TabsContent>

                {/* ── Aba: Acesso ── */}
                <TabsContent value="acesso" className="space-y-4 pt-2">
                  {/* Nível de acesso */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Nível de acesso</p>
                    <label className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${form.is_admin ? "border-amber-400 bg-amber-50" : "border-border bg-muted/10"}`}>
                      <input type="checkbox" checked={form.is_admin}
                        onChange={e => setForm(p => ({
                          ...p, is_admin: e.target.checked,
                          pode_incluir: e.target.checked || p.pode_incluir,
                          pode_editar:  e.target.checked || p.pode_editar,
                          pode_excluir: e.target.checked || p.pode_excluir,
                          modulos:      e.target.checked ? ALL_MODULE_IDS : p.modulos,
                        }))}
                        className="h-4 w-4 cursor-pointer" />
                      <div>
                        <p className="font-semibold text-sm">Administrador Geral</p>
                        <p className="text-xs text-muted-foreground">Acesso total — todas as abas de módulos ficam disponíveis</p>
                      </div>
                    </label>

                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { key: "pode_incluir", label: "Incluir", desc: "Criar registros" },
                        { key: "pode_editar",  label: "Editar",  desc: "Alterar registros" },
                        { key: "pode_excluir", label: "Excluir", desc: "Remover registros", danger: true },
                      ].map(({ key, label, desc, danger }) => (
                        <label key={key}
                          className={`flex flex-col gap-1 p-3 rounded-lg border cursor-pointer transition-colors text-center ${
                            form.is_admin || form[key as keyof typeof form]
                              ? "border-primary/40 bg-primary/5"
                              : "border-border bg-muted/10 opacity-60"
                          } ${form.is_admin ? "pointer-events-none" : ""}`}
                        >
                          <input type="checkbox"
                            checked={form.is_admin || form[key as keyof typeof form] as boolean}
                            disabled={form.is_admin}
                            onChange={e => setForm(p => ({ ...p, [key]: e.target.checked }))}
                            className="mx-auto h-4 w-4" />
                          <p className={`text-xs font-semibold ${danger && !form.is_admin ? "text-destructive" : ""}`}>{label}</p>
                          <p className="text-[10px] text-muted-foreground">{desc}</p>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Seleção de módulos — define quais abas aparecem */}
                  <div className="border-t pt-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                        Módulos disponíveis
                        <span className="ml-1 font-normal normal-case">(cada módulo selecionado vira uma aba)</span>
                      </p>
                      {!form.is_admin && (
                        <button type="button" className="text-xs text-primary underline shrink-0"
                          onClick={() => setForm(p => ({ ...p, modulos: p.modulos.length === ALL_MODULE_IDS.length ? [] : ALL_MODULE_IDS }))}>
                          {form.modulos.length === ALL_MODULE_IDS.length ? "Desmarcar todos" : "Selecionar todos"}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      {MODULES.map(m => {
                        const active = form.is_admin || form.modulos.includes(m.id);
                        return (
                          <label key={m.id}
                            className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                              active ? "border-primary/40 bg-primary/5" : "border-border bg-muted/10 opacity-60"
                            } ${form.is_admin ? "pointer-events-none" : ""}`}
                          >
                            <input type="checkbox" checked={active} disabled={form.is_admin}
                              onChange={() => toggleModulo(m.id)} className="h-4 w-4" />
                            <m.icon className="h-4 w-4 text-primary shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium">{m.label}</p>
                              <p className="text-xs text-muted-foreground truncate">{m.description}</p>
                            </div>
                            {active && (
                              <button type="button"
                                className="text-[10px] text-primary underline shrink-0"
                                onClick={e => { e.preventDefault(); setActiveTab(m.id); }}>
                                Configurar →
                              </button>
                            )}
                          </label>
                        );
                      })}
                    </div>

                    {form.is_admin && (
                      <p className="text-xs text-muted-foreground italic">Administradores têm acesso a todos os módulos.</p>
                    )}
                  </div>
                </TabsContent>

                {/* ── Aba por módulo (geradas dinamicamente) ── */}
                {MODULES.map(m => (
                  <TabsContent key={m.id} value={m.id} className="space-y-4 pt-2">
                    {/* Header do módulo */}
                    <div className="flex items-center gap-3 p-4 rounded-lg border bg-primary/5 border-primary/20">
                      <div className="p-2 rounded-md bg-primary/10">
                        <m.icon className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <p className="font-semibold">{m.label}</p>
                        <p className="text-xs text-muted-foreground">{m.description}</p>
                      </div>
                      <Badge variant="secondary" className="ml-auto text-xs text-green-700 bg-green-100">
                        Habilitado
                      </Badge>
                    </div>

                    {/* Permissões específicas do módulo (herda as gerais por padrão) */}
                    <div className="space-y-2">
                      <p className="text-xs text-muted-foreground">
                        Este módulo respeita as permissões definidas na aba <strong>Acesso</strong> (Incluir / Editar / Excluir).
                      </p>
                    </div>

                    {/* Itens do menu liberados neste módulo */}
                    {(m.subModules?.length ?? 0) > 0 && (
                      <div className="border-t pt-4 space-y-2">
                        <p className="text-sm font-medium">Telas liberadas</p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {m.subModules!.map(s => {
                            const marcado = form.is_admin || form.modulos.includes(s.id);
                            return (
                              <label key={s.id} className={`flex items-center gap-2 p-2.5 rounded-lg border text-sm ${marcado ? "border-primary/40 bg-primary/5" : "border-border"} ${form.is_admin ? "opacity-70" : "cursor-pointer"}`}>
                                <input type="checkbox" className="h-4 w-4" checked={marcado} disabled={form.is_admin}
                                  onChange={() => {
                                    const modulos = alternarSubmodulo(form.modulos, m.id, s.id);
                                    setForm(p => ({ ...p, modulos }));
                                    if (!modulos.includes(m.id)) setActiveTab("acesso");
                                  }} />
                                {s.label}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Configurações específicas por módulo */}
                    {m.id === "rotinas" && (
                      <div className="border-t pt-4 space-y-5">
                        {/* Papel */}
                        <div className="space-y-2">
                          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Papel nas tarefas</p>
                          <div className="grid grid-cols-1 gap-2">
                            {PAPEL_ROTINAS_OPTIONS.map(o => {
                              const selected = form.papel_rotinas === o.value;
                              const descs: Record<string, string> = {
                                gerente:     "Vê e executa todas as tarefas do escritório; pode fiscalizar o operacional",
                                operacional: "Vê apenas as empresas onde é responsável e executa suas tarefas",
                              };
                              return (
                                <label key={o.value}
                                  className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                                    selected ? "border-primary/40 bg-primary/5" : "border-border bg-muted/10 opacity-70"
                                  }`}
                                >
                                  <input type="radio" name="papel_rotinas" value={o.value}
                                    checked={selected}
                                    onChange={() => setForm(p => ({ ...p, papel_rotinas: o.value }))}
                                    className="h-4 w-4 cursor-pointer" />
                                  <div>
                                    <p className="text-sm font-medium">{o.label}</p>
                                    <p className="text-xs text-muted-foreground">{descs[o.value]}</p>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        {/* Departamentos */}
                        {form.papel_rotinas !== "" && (
                          <div className="space-y-2">
                            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Departamentos sob responsabilidade</p>
                            <p className="text-xs text-muted-foreground">As tarefas geradas automaticamente serão atribuídas a este membro conforme o departamento marcado.</p>
                            <div className="grid grid-cols-2 gap-2">
                              {TODOS_DEPARTAMENTOS.map(dep => {
                                const active = form.departamentos.includes(dep);
                                return (
                                  <label key={dep}
                                    className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors text-sm ${
                                      active ? "border-primary/40 bg-primary/5 font-medium" : "border-border bg-muted/10 opacity-70"
                                    }`}
                                  >
                                    <input type="checkbox" checked={active}
                                      onChange={() => setForm(p => ({
                                        ...p,
                                        departamentos: active
                                          ? p.departamentos.filter(d => d !== dep)
                                          : [...p.departamentos, dep],
                                      }))}
                                      className="h-4 w-4" />
                                    {dep}
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {m.id === "financeiro" && (
                      <div className="border-t pt-4">
                        <p className="text-xs text-muted-foreground bg-muted/30 rounded p-3">
                          Acesso ao módulo Financeiro: contas a pagar, conciliação bancária e integrações com o Finance AI.
                        </p>
                      </div>
                    )}

                    {m.id === "certidoes" && (
                      <div className="border-t pt-4">
                        <p className="text-xs text-muted-foreground bg-muted/30 rounded p-3">
                          Acesso ao monitoramento de certidões fiscais (FGTS, INSS, Receita Federal, etc.) de todas as empresas.
                        </p>
                      </div>
                    )}

                    {m.id === "certificados" && (
                      <div className="border-t pt-4">
                        <p className="text-xs text-muted-foreground bg-muted/30 rounded p-3">
                          Acesso ao controle de vencimento de certificados digitais A1 e A3.
                        </p>
                      </div>
                    )}

                    {m.id === "caixas" && (
                      <div className="border-t pt-4">
                        <p className="text-xs text-muted-foreground bg-muted/30 rounded p-3">
                          Acesso à gestão de contratos de caixas postais eletrônicas (e-CAC, JUCERJA, etc.).
                        </p>
                      </div>
                    )}
                  </TabsContent>
                ))}

              </Tabs>

              <Button type="submit" className="w-full">
                {editingId ? "Salvar Alterações" : "Cadastrar na Equipe"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Tabela */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome e E-mail</TableHead>
                <TableHead>Departamento</TableHead>
                <TableHead>Perfil</TableHead>
                <TableHead>Permissões</TableHead>
                <TableHead>Módulos</TableHead>
                <TableHead>Rotinas</TableHead>
                <TableHead className="w-12 text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usuarios.length > 0 ? usuarios.map(u => (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="font-medium">{u.nome}</div>
                    <div className="text-sm text-muted-foreground">{u.email}</div>
                    {!u.user_id && <Badge variant="outline" className="mt-1 border-destructive/40 text-destructive text-[10px]">Sem login: clique no envelope para mandar o convite</Badge>}
                    {u.cpf && <div className="text-xs text-muted-foreground opacity-70">CPF: {u.cpf}</div>}
                  </TableCell>
                  <TableCell>
                    {(() => {
                      const dept = departamentosDisponiveis.find(d => d.id === u.departamento_id);
                      if (!dept) return <span className="text-muted-foreground text-xs italic">Nenhum</span>;
                      return (
                        <span
                          className="text-xs font-medium px-2 py-0.5 rounded-full"
                          style={{ backgroundColor: dept.cor + "20", color: dept.cor }}
                        >
                          {dept.nome}
                        </span>
                      );
                    })()}
                  </TableCell>
                  <TableCell>
                    {u.is_admin
                      ? <span className="inline-flex items-center px-2 py-1 bg-amber-100 text-amber-700 text-xs font-semibold rounded"><Users className="mr-1 h-3 w-3" />Admin Global</span>
                      : <span className="inline-flex items-center px-2 py-1 bg-slate-100 text-slate-600 text-xs font-semibold rounded">Funcionário(a)</span>}
                  </TableCell>
                  <TableCell className="text-xs">
                    {u.is_admin ? <span className="text-muted-foreground">Total</span> : (
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1">{u.pode_incluir ? <span className="text-green-600">✓</span> : <span className="text-red-400">✗</span>} Incluir</div>
                        <div className="flex items-center gap-1">{u.pode_editar  ? <span className="text-green-600">✓</span> : <span className="text-red-400">✗</span>} Editar</div>
                        <div className="flex items-center gap-1">{u.pode_excluir ? <span className="text-green-600">✓</span> : <span className="text-red-400">✗</span>} Excluir</div>
                      </div>
                    )}
                  </TableCell>
                  <TableCell>{moduloLabel(u)}</TableCell>
                  <TableCell>
                    {(() => {
                      const papel = (u as any).papel_rotinas ?? "";
                      const opt = PAPEL_ROTINAS_OPTIONS.find(o => o.value === papel);
                      if (!opt) return <span className="text-xs text-muted-foreground italic">—</span>;
                      const cor = papel === "gerente" ? "text-blue-700 border-blue-300" : "text-amber-700 border-amber-300";
                      return <Badge variant="outline" className={`text-[10px] ${cor}`}>{opt.label}</Badge>;
                    })()}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1 justify-end">
                      <Button variant="ghost" size="icon" title="Enviar link para criar senha" aria-label={`Enviar link para ${u.nome} criar a senha`} onClick={() => enviarLink(u)}>
                        <Mail className="h-4 w-4 text-muted-foreground hover:text-primary" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handleEdit(u)}>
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
                            <AlertDialogTitle>Remover membro?</AlertDialogTitle>
                            <AlertDialogDescription>
                              <strong>{u.nome}</strong> perderá acesso ao sistema.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancelar</AlertDialogCancel>
                            <AlertDialogAction onClick={() => handleDelete(u.id, (u as any).user_id)} className="bg-destructive hover:bg-destructive/90">
                              Remover
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              )) : (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    <Users className="mx-auto h-8 w-8 mb-2 opacity-40" />
                    Nenhum membro cadastrado na equipe
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

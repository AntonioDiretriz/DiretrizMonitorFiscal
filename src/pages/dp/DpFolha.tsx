import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, ChevronDown, ChevronRight, Copy, Folder, FolderOpen, Loader2, Pencil, Plus, Search, Ticket, Wallet } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import {
  STATUS_FOLHA, chaveCompetencia, competenciaValida, lerPlanilha, lerRelacao, listaEmails, proximaCompetencia, type ModuloFolha,
  type PlanilhaLida,
} from "@/lib/dp/folha";
import { buscarContato, salvarContato } from "@/lib/dp/contato";
import { ImportarPlanilhaLivre, type ImportacaoLivre } from "@/components/dp/ImportarPlanilhaLivre";
import { modeloParaSalvar } from "@/lib/dp/modelo-importacao";

type Competencia = {
  id: string; empresa_id: string; competencia: string; departamento: string; status: string; created_at: string;
  criado_por: string | null; criado_por_email: string | null;
};

/** Mais recente primeiro; no mesmo mês, por setor. */
const ordenar = (a: Competencia, b: Competencia) =>
  chaveCompetencia(b.competencia).localeCompare(chaveCompetencia(a.competencia)) || a.departamento.localeCompare(b.departamento);
const rotulo = (c: Pick<Competencia, "competencia" | "departamento">) => c.departamento ? `${c.competencia} · ${c.departamento}` : c.competencia;
type EmpresaDP = {
  id: string; razao_social: string; cnpj: string; codigo_dominio: string | null; grupo_economico: string | null;
  /** Marcação do cadastro: a empresa lança Variáveis da Folha / VR. */
  dp_variaveis?: boolean | null; dp_vr?: boolean | null;
};
const CAMPO_FLAG = { variaveis: "dp_variaveis", vr: "dp_vr" } as const;
const SEM_GRUPO = "Sem grupo econômico";
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const anoDe = (c: string) => (competenciaValida(c) ? c.slice(3) : "");
const mesDe = (c: string) => (competenciaValida(c) ? c.slice(0, 2) : "");
const nomeMes = (c: string) => (competenciaValida(c) ? `${MESES[Number(c.slice(0, 2)) - 1]} de ${c.slice(3)}` : c || "Sem competência");
const nomeGrupo = (e: EmpresaDP) => e.grupo_economico?.trim().toUpperCase() || SEM_GRUPO;

const TEXTOS: Record<ModuloFolha, { titulo: string; descricao: string; icon: typeof Wallet }> = {
  variaveis: {
    titulo: "Variáveis da Folha",
    descricao: "Monte a planilha de cada empresa, envie o link e o cliente preenche os valores (comissões, horas extras, faltas…).",
    icon: Wallet,
  },
  vr: {
    titulo: "VR",
    descricao: "Planilhas de vale-refeição preenchidas pela equipe, com exportação TXT para o Domínio.",
    icon: Ticket,
  },
};

function useEmpresasDP() {
  return useQuery({
    queryKey: ["dp-empresas"],
    queryFn: async () => {
      const base = "id, razao_social, cnpj, codigo_dominio, grupo_economico";
      const comFlags = await db.from("empresas").select(`${base}, dp_variaveis, dp_vr`).eq("ativa", true).order("razao_social");
      let data: unknown[] | null = comFlags.data, error = comFlags.error;
      // Banco ainda sem as marcações de Variáveis/VR: segue sem o filtro
      if (error && /dp_variaveis|dp_vr/.test(error.message ?? "")) {
        const semFlags = await db.from("empresas").select(base).eq("ativa", true).order("razao_social");
        data = semFlags.data; error = semFlags.error;
      }
      if (error) throw error;
      return (data ?? []) as EmpresaDP[];
    },
  });
}

export default function DpFolha({ modulo }: { modulo: ModuloFolha }) {
  const navigate = useNavigate();
  const [busca, setBusca] = useState("");
  const [novaAberta, setNovaAberta] = useState(false);
  const [grupoAberto, setGrupoAberto] = useState<string | null>(null);
  const [empresaInicial, setEmpresaInicial] = useState<string | undefined>();
  const [responsavel, setResponsavel] = useState("todas");
  const [ano, setAno] = useState("todos");
  const [mes, setMes] = useState("todos");
  const { isAdmin, user } = useAuth();
  const empresas = useEmpresasDP();
  const { titulo, descricao, icon: Icon } = TEXTOS[modulo];
  // Empresas marcadas no cadastro para este módulo. Sem nenhuma marcada, a tela mostra todas (como antes).
  const flag = CAMPO_FLAG[modulo];
  const marcadas = useMemo(() => (empresas.data ?? []).filter((e) => e[flag]), [empresas.data, flag]);
  const [soMarcadas, setSoMarcadas] = useState(true);
  const [marcarAberto, setMarcarAberto] = useState(false);
  const filtrandoMarcadas = soMarcadas && marcadas.length > 0;
  const empresasDaTela = filtrandoMarcadas ? marcadas : (empresas.data ?? []);

  const comps = useQuery({
    queryKey: ["dp-competencias", modulo],
    queryFn: async () => {
      const { data, error } = await db.from("dp_folha_competencias").select("id, empresa_id, competencia, departamento, status, created_at, criado_por, criado_por_email").eq("modulo", modulo);
      if (error) throw error;
      return (data ?? []) as Competencia[];
    },
  });

  const responsaveis = useMemo(
    () => [...new Set((comps.data ?? []).map((c) => c.criado_por_email).filter((e): e is string => Boolean(e)))].sort(),
    [comps.data],
  );
  const anos = useMemo(
    () => [...new Set((comps.data ?? []).map((c) => anoDe(c.competencia)).filter(Boolean))].sort().reverse(),
    [comps.data],
  );
  const visiveis = useMemo(() => (comps.data ?? []).filter((c) =>
    (responsavel === "todas" ? true
      : responsavel === "minhas" ? c.criado_por === user?.id
        : responsavel === "sem" ? !c.criado_por
          : c.criado_por_email === responsavel)
    && (ano === "todos" || anoDe(c.competencia) === ano)
    && (mes === "todos" || mesDe(c.competencia) === mes)), [comps.data, responsavel, user?.id, ano, mes]);
  const filtrandoPeriodo = ano !== "todos" || mes !== "todos";

  const grupos = useMemo(() => {
    const porEmpresa = new Map<string, Competencia[]>();
    for (const c of visiveis) porEmpresa.set(c.empresa_id, [...(porEmpresa.get(c.empresa_id) ?? []), c]);
    const t = busca.trim().toLowerCase();
    const filtrandoComp = ano !== "todos" || mes !== "todos" || responsavel !== "todas";
    return empresasDaTela
      // Só marcadas: aparecem mesmo sem competência ainda (para criar a primeira)
      .filter((e) => porEmpresa.has(e.id) || (filtrandoMarcadas && !filtrandoComp))
      .filter((e) => !t || e.razao_social.toLowerCase().includes(t) || e.cnpj.includes(t) || nomeGrupo(e).toLowerCase().includes(t))
      .map((e) => ({ empresa: e, comps: [...(porEmpresa.get(e.id) ?? [])].sort(ordenar) }));
  }, [visiveis, empresasDaTela, filtrandoMarcadas, busca, ano, mes, responsavel]);

  /** Pastas por grupo econômico (as sem grupo ficam por último). */
  const pastas = useMemo(() => {
    const m = new Map<string, typeof grupos>();
    for (const g of grupos) m.set(nomeGrupo(g.empresa), [...(m.get(nomeGrupo(g.empresa)) ?? []), g]);
    return [...m.entries()].sort(([a], [b]) => (a === SEM_GRUPO ? 1 : b === SEM_GRUPO ? -1 : a.localeCompare(b)));
  }, [grupos]);
  const qc = useQueryClient();
  const editarGrupo = async (e: EmpresaDP) => {
    const novo = window.prompt(`Grupo econômico de ${e.razao_social} (deixe vazio para nenhum)`, e.grupo_economico ?? "");
    if (novo === null) return;
    const { error } = await db.from("empresas").update({ grupo_economico: novo.trim().toUpperCase() || null }).eq("id", e.id);
    if (error) { toast.error(error.message); return; }
    qc.invalidateQueries({ queryKey: ["dp-empresas"] });
  };

  const pendentes = visiveis.filter((c) => c.status === "enviado" || c.status === "reaberto").length;
  const preenchidas = visiveis.filter((c) => c.status === "preenchido").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Icon className="h-6 w-6 text-primary" />{titulo}</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">{descricao}</p>
        </div>
        <Button onClick={() => { setEmpresaInicial(undefined); setNovaAberta(true); }}><Plus className="mr-2 h-4 w-4" />Nova competência</Button>
      </div>

      {modulo === "variaveis" && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Empresas</p><p className="text-2xl font-bold">{grupos.length}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Aguardando cliente</p><p className="text-2xl font-bold text-blue-600">{pendentes}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Preenchidas pelo cliente</p><p className="text-2xl font-bold text-emerald-600">{preenchidas}</p></CardContent></Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar empresa ou CNPJ" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        {isAdmin && (
          <Select value={responsavel} onValueChange={setResponsavel}>
            <SelectTrigger className="w-64" aria-label="Filtrar por responsável"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas as responsáveis</SelectItem>
              <SelectItem value="minhas">Só as minhas</SelectItem>
              {responsaveis.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}
              <SelectItem value="sem">Sem responsável</SelectItem>
            </SelectContent>
          </Select>
        )}
        <Select value={ano} onValueChange={setAno}>
          <SelectTrigger className="w-36" aria-label="Filtrar por ano"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os anos</SelectItem>
            {anos.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={mes} onValueChange={setMes}>
          <SelectTrigger className="w-40" aria-label="Filtrar por mês"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os meses</SelectItem>
            {MESES.map((m, i) => <SelectItem key={m} value={String(i + 1).padStart(2, "0")}>{m}</SelectItem>)}
          </SelectContent>
        </Select>
        {filtrandoPeriodo && (
          <Button variant="link" size="sm" className="h-auto px-0 text-xs" onClick={() => { setAno("todos"); setMes("todos"); }}>Limpar período</Button>
        )}
        <div className="flex items-center gap-3 sm:ml-auto">
          {marcadas.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={soMarcadas} onCheckedChange={(v) => setSoMarcadas(v === true)} />
              Só empresas marcadas ({marcadas.length})
            </label>
          )}
          <Button variant="outline" size="sm" onClick={() => setMarcarAberto(true)}>Marcar empresas</Button>
        </div>
      </div>
      {marcadas.length === 0 && !empresas.isLoading && (
        <p className="text-xs text-muted-foreground">
          Dica: marque quais empresas lançam {modulo === "vr" ? "VR" : "Variáveis da Folha"} (botão “Marcar empresas” ou no cadastro da empresa) para esta tela mostrar só elas.
        </p>
      )}

      {comps.isLoading || empresas.isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : comps.error ? (
        <p className="text-sm text-destructive">Não foi possível carregar. Verifique se a migração do Departamento Pessoal foi aplicada.</p>
      ) : grupos.length === 0 ? (
        <Card><CardContent className="p-12 text-center text-sm text-muted-foreground">
          {filtrandoPeriodo || busca.trim() || responsavel !== "todas" ? "Nenhuma competência com esses filtros." : "Nenhuma competência ainda. Clique em “Nova competência” para começar."}
        </CardContent></Card>
      ) : (
        <div className="space-y-3">
          {pastas.map(([grupo, itens]) => (
            <PastaGrupo key={grupo} nome={grupo} itens={itens} semGrupo={grupo === SEM_GRUPO} aberta={pastas.length === 1 || !!busca.trim()}
              onCompetenciaGrupo={() => setGrupoAberto(grupo)}>
              <div className="grid gap-4 md:grid-cols-2">
                {itens.map(({ empresa, comps: lista }) => (
                  <EmpresaCard key={empresa.id} empresa={empresa} lista={lista} modulo={modulo} isAdmin={isAdmin} tudoAberto={filtrandoPeriodo}
                    onAbrir={(id) => navigate(`/dp/competencia/${id}`)}
                    onNova={() => { setEmpresaInicial(empresa.id); setNovaAberta(true); }}
                    onGrupo={() => editarGrupo(empresa)} />
                ))}
              </div>
            </PastaGrupo>
          ))}
        </div>
      )}

      <NovaCompetencia
        aberta={novaAberta} onOpenChange={setNovaAberta} modulo={modulo}
        empresaInicial={empresaInicial} empresas={empresasDaTela} competencias={comps.data ?? []}
        onCriada={(id) => navigate(`/dp/competencia/${id}`)}
      />

      <CompetenciaDoGrupo
        grupo={grupoAberto} onClose={() => setGrupoAberto(null)} modulo={modulo}
        empresas={empresasDaTela.filter((e) => grupoAberto && nomeGrupo(e) === grupoAberto)}
        competencias={comps.data ?? []}
      />

      <MarcarEmpresas aberta={marcarAberto} onOpenChange={setMarcarAberto} modulo={modulo} empresas={empresas.data ?? []} />
    </div>
  );
}

function PastaGrupo({ nome, itens, semGrupo, aberta, onCompetenciaGrupo, children }: {
  nome: string; itens: { empresa: EmpresaDP; comps: Competencia[] }[]; semGrupo: boolean; aberta: boolean;
  onCompetenciaGrupo: () => void; children: React.ReactNode;
}) {
  const [aberto, setAberto] = useState(aberta);
  const todas = itens.flatMap((i) => i.comps);
  const aguardando = todas.filter((c) => c.status === "enviado" || c.status === "reaberto").length;
  const Icone = aberto ? FolderOpen : Folder;
  return (
    <Collapsible open={aberto || aberta} onOpenChange={setAberto} className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Icone className={`h-5 w-5 shrink-0 ${semGrupo ? "text-muted-foreground" : "text-primary"}`} />
          <span className="min-w-0">
            <span className="block truncate font-semibold">{nome}</span>
            <span className="text-xs text-muted-foreground">
              {itens.length} empresa(s) · {todas.length} competência(s){aguardando ? ` · ${aguardando} aguardando cliente` : ""}
            </span>
          </span>
          <ChevronDown className={`ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform ${aberto || aberta ? "rotate-180" : ""}`} />
        </CollapsibleTrigger>
        {!semGrupo && (
          <Button size="sm" variant="outline" onClick={onCompetenciaGrupo}><Copy className="mr-1 h-3.5 w-3.5" />Competência do grupo</Button>
        )}
      </div>
      <CollapsibleContent className="border-t p-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function EmpresaCard({ empresa, lista, modulo, isAdmin, tudoAberto, onAbrir, onNova, onGrupo }: {
  empresa: EmpresaDP; lista: Competencia[]; modulo: ModuloFolha; isAdmin: boolean; tudoAberto: boolean;
  onAbrir: (id: string) => void; onNova: () => void; onGrupo: () => void;
}) {
  /** Ano → meses (mais recente primeiro) → setores. A lista já vem ordenada. */
  const porAno = useMemo(() => {
    const anos: { ano: string; meses: { comp: string; itens: Competencia[] }[] }[] = [];
    for (const c of lista) {
      const a = anoDe(c.competencia) || "—";
      let grupoAno = anos.find((x) => x.ano === a);
      if (!grupoAno) { grupoAno = { ano: a, meses: [] }; anos.push(grupoAno); }
      let grupoMes = grupoAno.meses.find((m) => m.comp === c.competencia);
      if (!grupoMes) { grupoMes = { comp: c.competencia, itens: [] }; grupoAno.meses.push(grupoMes); }
      grupoMes.itens.push(c);
    }
    return anos;
  }, [lista]);
  // Só o mês mais recente começa aberto; com filtro de período, tudo aberto.
  const [abertos, setAbertos] = useState<Set<string>>(() => new Set(lista[0] ? [lista[0].competencia] : []));
  const alternar = (comp: string) => setAbertos((s) => {
    const n = new Set(s);
    if (n.has(comp)) n.delete(comp); else n.add(comp);
    return n;
  });
  const variosAnos = porAno.length > 1;
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Building2 className="h-5 w-5" /></div>
            <div className="min-w-0">
              <h2 className="truncate font-semibold leading-tight">{empresa.razao_social}</h2>
              <p className="text-xs text-muted-foreground">
                Cód. Domínio {empresa.codigo_dominio || "—"} · CNPJ {empresa.cnpj || "—"} ·{" "}
                <button type="button" className="inline-flex items-center gap-0.5 underline-offset-2 hover:text-primary hover:underline" onClick={onGrupo} title="Alterar grupo econômico">
                  Grupo: {empresa.grupo_economico || "nenhum"}<Pencil className="h-3 w-3" />
                </button>
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={onNova}><Plus className="mr-1 h-3.5 w-3.5" />Competência</Button>
        </div>
        <div className="mt-4 space-y-3">
          {!lista.length && <p className="text-sm text-muted-foreground">Nenhuma competência ainda.</p>}
          {porAno.map(({ ano: a, meses }) => (
            <div key={a} className="space-y-1.5">
              {variosAnos && <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{a}</p>}
              {meses.map(({ comp, itens }) => {
                const aberto = tudoAberto || abertos.has(comp);
                const aguardando = itens.filter((c) => c.status === "enviado" || c.status === "reaberto").length;
                const preenchidos = itens.filter((c) => c.status === "preenchido").length;
                return (
                  <div key={comp} className="rounded-md border">
                    <button type="button" onClick={() => alternar(comp)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50">
                      <span className="flex items-center gap-2 font-medium">
                        <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${aberto ? "" : "-rotate-90"}`} />
                        {nomeMes(comp)}
                        <span className="text-xs font-normal text-muted-foreground">{itens.length} setor(es)</span>
                      </span>
                      {modulo === "variaveis" && (
                        <span className="text-xs">
                          {preenchidos > 0 && <span className="text-emerald-700">{preenchidos} preenchido(s)</span>}
                          {preenchidos > 0 && aguardando > 0 && <span className="text-muted-foreground"> · </span>}
                          {aguardando > 0 && <span className="text-blue-700">{aguardando} aguardando</span>}
                        </span>
                      )}
                    </button>
                    {aberto && (
                      <div className="space-y-1.5 border-t p-2">
                        {itens.map((c) => (
                          <button key={c.id} type="button" onClick={() => onAbrir(c.id)}
                            className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-sm transition hover:border-primary">
                            <span className="min-w-0 text-left">
                              <span className="font-medium">{c.departamento || "Geral (sem setor)"}</span>
                              {isAdmin && c.criado_por_email && <span className="block truncate text-xs text-muted-foreground">{c.criado_por_email}</span>}
                            </span>
                            <span className="flex items-center gap-2">
                              {modulo === "variaveis" && <Badge variant="outline" className={STATUS_FOLHA[c.status]?.cls}>{STATUS_FOLHA[c.status]?.label ?? c.status}</Badge>}
                              <ChevronRight className="h-4 w-4 text-muted-foreground" />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/** Marca de uma vez quais empresas lançam Variáveis / VR (o mesmo campo do cadastro da empresa). */
export function MarcarEmpresas({ aberta, onOpenChange, modulo, empresas }: {
  aberta: boolean; onOpenChange: (o: boolean) => void; modulo: ModuloFolha; empresas: EmpresaDP[];
}) {
  const flag = CAMPO_FLAG[modulo];
  const qc = useQueryClient();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busca, setBusca] = useState("");
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    if (aberta) { setSel(new Set(empresas.filter((e) => e[flag]).map((e) => e.id))); setBusca(""); }
  }, [aberta]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = busca.trim().toLowerCase();
  const lista = empresas.filter((e) => !t || e.razao_social.toLowerCase().includes(t) || (e.cnpj ?? "").includes(t) || (e.grupo_economico ?? "").toLowerCase().includes(t));
  const alternar = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const nome = modulo === "vr" ? "VR" : "Variáveis da Folha";

  async function salvar() {
    const ligar = empresas.filter((e) => sel.has(e.id) && !e[flag]).map((e) => e.id);
    const desligar = empresas.filter((e) => !sel.has(e.id) && e[flag]).map((e) => e.id);
    setSalvando(true);
    try {
      for (const [ids, valor] of [[ligar, true], [desligar, false]] as const) {
        if (!ids.length) continue;
        const { error } = await db.from("empresas").update({ [flag]: valor }).in("id", ids);
        if (error) {
          toast.error("Não foi possível salvar", {
            description: /dp_variaveis|dp_vr/.test(error.message) ? "Falta aplicar a atualização do banco (marcações de Variáveis/VR)." : error.message,
          });
          return;
        }
      }
      toast.success(`${sel.size} empresa(s) marcada(s) para ${nome}`);
      qc.invalidateQueries({ queryKey: ["dp-empresas"] });
      onOpenChange(false);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={aberta} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader><DialogTitle>Empresas que lançam {nome}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <Input placeholder="Buscar empresa, CNPJ ou grupo" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{sel.size} marcada(s)</span>
            <span className="flex gap-3">
              <button type="button" className="hover:text-primary hover:underline" onClick={() => setSel((s) => new Set([...s, ...lista.map((e) => e.id)]))}>Marcar {t ? "as da busca" : "todas"}</button>
              <button type="button" className="hover:text-primary hover:underline" onClick={() => setSel((s) => { const n = new Set(s); lista.forEach((e) => n.delete(e.id)); return n; })}>Desmarcar {t ? "as da busca" : "todas"}</button>
            </span>
          </div>
          <div className="max-h-[50vh] space-y-1 overflow-y-auto rounded-md border p-2">
            {lista.map((e) => (
              <label key={e.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/50">
                <Checkbox checked={sel.has(e.id)} onCheckedChange={() => alternar(e.id)} aria-label={e.razao_social} />
                <span className="min-w-0 flex-1 truncate">{e.razao_social}</span>
                {e.grupo_economico && <span className="shrink-0 text-xs text-muted-foreground">{e.grupo_economico}</span>}
              </label>
            ))}
            {!lista.length && <p className="p-2 text-sm text-muted-foreground">Nenhuma empresa encontrada.</p>}
          </div>
          <p className="text-xs text-muted-foreground">Também dá para marcar no cadastro da empresa (Configuração → Empresas).</p>
          <Button className="w-full" onClick={salvar} disabled={salvando}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Cria a competência do mês para as empresas do grupo, copiando a anterior de cada uma
 * (funcionários e rubricas do mesmo setor). O e-mail do gestor é o cadastrado por
 * empresa + setor, então vale automaticamente para o mês novo.
 * Com um setor informado (ex.: NOVOS), lista só esse setor em cada empresa do grupo.
 */
function CompetenciaDoGrupo({ grupo, onClose, modulo, empresas, competencias }: {
  grupo: string | null; onClose: () => void; modulo: ModuloFolha; empresas: EmpresaDP[]; competencias: Competencia[];
}) {
  const qc = useQueryClient();
  const { ownerUserId } = useAuth();
  const [comp, setComp] = useState("");
  const [setorFiltro, setSetorFiltro] = useState("");
  const [emailNovo, setEmailNovo] = useState("");
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [salvando, setSalvando] = useState(false);
  const setor = setorFiltro.trim().toUpperCase();

  const doGrupo = useMemo(() => competencias.filter((c) => empresas.some((e) => e.id === c.empresa_id)), [competencias, empresas]);
  const setoresDoGrupo = useMemo(() => [...new Set(doGrupo.map((c) => c.departamento).filter(Boolean))].sort(), [doGrupo]);

  // Sem setor: uma linha por empresa + setor já usado. Com setor: uma linha por empresa, naquele setor.
  const alvos = useMemo(() => empresas.flatMap((e) => {
    const daEmpresa = competencias.filter((c) => c.empresa_id === e.id);
    const setores = setor ? [setor] : [...new Set(daEmpresa.map((c) => c.departamento))];
    return (setores.length ? setores : [""]).map((st) => ({
      chave: `${e.id}|${st}`, empresa: e, setor: st,
      ultima: daEmpresa.filter((c) => c.departamento === st).sort(ordenar)[0] as Competencia | undefined,
    }));
  }).sort((a, b) => a.empresa.razao_social.localeCompare(b.empresa.razao_social) || a.setor.localeCompare(b.setor)), [empresas, competencias, setor]);
  const existe = (a: (typeof alvos)[number], mes: string) =>
    competencias.some((c) => c.empresa_id === a.empresa.id && c.departamento === a.setor && c.competencia === mes);
  /** Marca as que ainda não têm o mês; com setor informado, só as que já usavam esse setor. */
  const sugerirMarcados = (lista: typeof alvos, mes: string) =>
    new Set(lista.filter((a) => !existe(a, mes) && (!setor || a.ultima || lista.every((x) => !x.ultima))).map((a) => a.chave));

  // E-mails do gestor já cadastrados (empresa + setor)
  const contatos = useQuery({
    queryKey: ["dp-contatos-grupo", modulo, empresas.map((e) => e.id).join(",")],
    enabled: !!grupo && empresas.length > 0,
    queryFn: async () => {
      const { data, error } = await db.from("dp_folha_contatos").select("empresa_id, departamento, emails")
        .eq("modulo", modulo).in("empresa_id", empresas.map((e) => e.id));
      if (error) throw error;
      return new Map(((data ?? []) as { empresa_id: string; departamento: string; emails: string }[]).map((c) => [`${c.empresa_id}|${c.departamento}`, c.emails]));
    },
  });
  const emailDe = (chave: string) => contatos.data?.get(chave) ?? "";

  const abrir = (o: boolean) => {
    if (!o) { onClose(); return; }
  };
  // Ao abrir: sugere o mês seguinte ao mais recente do grupo
  const [grupoIniciado, setGrupoIniciado] = useState<string | null>(null);
  if (grupo && grupoIniciado !== grupo) {
    const maisRecente = alvos.map((a) => a.ultima).filter(Boolean).sort((a, b) => ordenar(a!, b!))[0];
    const mes = proximaCompetencia(maisRecente?.competencia);
    setGrupoIniciado(grupo);
    setComp(mes);
    setSetorFiltro("");
    setEmailNovo("");
    setMarcados(sugerirMarcados(alvos, mes));
  }
  if (!grupo && grupoIniciado) setGrupoIniciado(null);

  // Trocou o setor: refaz a lista e as marcações
  const [setorIniciado, setSetorIniciado] = useState("");
  if (grupo && setorIniciado !== setor) {
    setSetorIniciado(setor);
    if (competenciaValida(comp)) setMarcados(sugerirMarcados(alvos, comp));
  }

  const escolhidos = alvos.filter((a) => marcados.has(a.chave) && !existe(a, comp));
  const semEmail = escolhidos.filter((a) => !emailDe(a.chave));

  async function criar() {
    if (!competenciaValida(comp)) { toast.error("Competência inválida. Use MM/AAAA."); return; }
    if (!escolhidos.length) { toast.error("Nenhuma empresa marcada (ou todas já têm essa competência)."); return; }
    if (emailNovo.trim() && listaEmails(emailNovo).invalidos.length) { toast.error("E-mail do gestor inválido", { description: listaEmails(emailNovo).invalidos.join(", ") }); return; }
    setSalvando(true);
    let criadas = 0;
    const falhas: string[] = [];
    try {
      for (const a of escolhidos) {
        const { data: c, error } = await db.from("dp_folha_competencias")
          .insert({ escritorio_id: ownerUserId, empresa_id: a.empresa.id, modulo, competencia: comp, departamento: a.setor }).select("id").single();
        if (error) { falhas.push(`${a.empresa.razao_social}${a.setor ? ` · ${a.setor}` : ""}: ${error.message}`); continue; }
        if (a.ultima) {
          const [{ data: rubs }, { data: funcs }] = await Promise.all([
            db.from("dp_folha_rubricas").select("nome, codigo, posicao").eq("competencia_id", a.ultima.id),
            db.from("dp_folha_funcionarios").select("tipo_calculo, codigo, nome, posicao").eq("competencia_id", a.ultima.id),
          ]);
          if (rubs?.length) await db.from("dp_folha_rubricas").insert(rubs.map((r) => ({ ...r, competencia_id: c.id })));
          if (funcs?.length) await db.from("dp_folha_funcionarios").insert(funcs.map((f) => ({ ...f, competencia_id: c.id })));
        } else if (modulo === "vr") {
          await db.from("dp_folha_rubricas").insert({ competencia_id: c.id, nome: "VALE REFEIÇÃO", codigo: "0253", posicao: 0 });
        }
        // Empresa/setor ainda sem e-mail do gestor: usa o informado aqui
        if (emailNovo.trim() && !emailDe(a.chave)) {
          const erro = await salvarContato({ empresa_id: a.empresa.id, modulo, departamento: a.setor }, ownerUserId, emailNovo);
          if (erro) falhas.push(`${a.empresa.razao_social}: e-mail não salvo (${erro})`);
        }
        criadas++;
      }
      if (falhas.length) toast.error(`${falhas.length} problema(s)`, { description: falhas.slice(0, 3).join(" · ") });
      if (criadas) toast.success(`${criadas} competência(s) ${comp}${setor ? ` · ${setor}` : ""} criada(s) no grupo ${grupo}`);
      qc.invalidateQueries({ queryKey: ["dp-competencias", modulo] });
      qc.invalidateQueries({ queryKey: ["dp-contato"] });
      qc.invalidateQueries({ queryKey: ["dp-contatos-grupo"] });
      if (!falhas.length) onClose();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={!!grupo} onOpenChange={abrir}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Competência do grupo {grupo}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Competência (MM/AAAA)</Label>
              <Input value={comp} onChange={(e) => {
                const mes = e.target.value;
                setComp(mes);
                if (competenciaValida(mes)) setMarcados(sugerirMarcados(alvos, mes));
              }} placeholder="01/2027" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="grupo-setor">Setor <span className="font-normal text-muted-foreground">(opcional)</span></Label>
              <Input id="grupo-setor" list="setores-grupo" value={setorFiltro} placeholder="Ex.: NOVOS — vazio = todos"
                onChange={(e) => setSetorFiltro(e.target.value)} />
              <datalist id="setores-grupo">{setoresDoGrupo.map((st) => <option key={st} value={st} />)}</datalist>
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">Empresas do grupo{setor ? ` · setor ${setor}` : ""}</p>
            <p className="text-xs text-muted-foreground">
              Cada uma é criada copiando funcionários e rubricas da competência anterior do mesmo setor. O e-mail do gestor já cadastrado
              continua valendo; depois é só incluir os funcionários novos.
            </p>
            <div className="mt-2 max-h-80 overflow-y-auto rounded-md border">
              {alvos.map((a) => {
                const ja = competenciaValida(comp) && existe(a, comp);
                const email = emailDe(a.chave);
                return (
                  <label key={a.chave} className={`flex items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 ${ja ? "opacity-60" : "cursor-pointer hover:bg-muted/50"}`}>
                    <Checkbox disabled={ja} checked={!ja && marcados.has(a.chave)} onCheckedChange={() => setMarcados((m) => {
                      const st = new Set(m); if (st.has(a.chave)) st.delete(a.chave); else st.add(a.chave); return st;
                    })} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{a.empresa.razao_social}{a.setor ? ` · ${a.setor}` : ""}</span>
                      <span className="text-xs text-muted-foreground">{ja ? "já existe" : a.ultima ? `copia de ${a.ultima.competencia}` : "planilha em branco (setor novo)"}</span>
                    </span>
                    <span className={`max-w-[45%] truncate text-xs ${email ? "text-emerald-700" : "text-amber-700"}`} title={email || undefined}>
                      {contatos.isLoading ? "…" : email ? email : "sem e-mail do gestor"}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          {semEmail.length > 0 && (
            <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-3">
              <Label htmlFor="grupo-email">E-mail do gestor da empresa para as {semEmail.length} marcada(s) sem e-mail <span className="font-normal text-muted-foreground">(opcional)</span></Label>
              <Input id="grupo-email" type="text" inputMode="email" placeholder="gestor@empresa.com.br" value={emailNovo} onChange={(e) => setEmailNovo(e.target.value)} />
              <p className="text-xs text-muted-foreground">Fica salvo para as próximas competências dessas empresas e setor.</p>
            </div>
          )}
          <Button className="w-full" onClick={criar} disabled={salvando}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Criar {escolhidos.length} competência(s)
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Origem = "copiar" | "branco" | "excel" | "relacao" | "livre";

function NovaCompetencia({ aberta, onOpenChange, modulo, empresaInicial, empresas, competencias, onCriada }: {
  aberta: boolean; onOpenChange: (o: boolean) => void; modulo: ModuloFolha; empresaInicial?: string;
  empresas: EmpresaDP[]; competencias: Competencia[]; onCriada: (id: string) => void;
}) {
  const qc = useQueryClient();
  const { ownerUserId, user } = useAuth();
  const [empresaId, setEmpresaId] = useState("");
  const [filtro, setFiltro] = useState("");
  const [comp, setComp] = useState("");
  const [setor, setSetor] = useState("");
  const [origem, setOrigem] = useState<Origem>("copiar");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [livre, setLivre] = useState<ImportacaoLivre | null>(null);
  const [salvando, setSalvando] = useState(false);
  // E-mail do responsável/gestor no cliente (cadastro por empresa + setor)
  const setorNorm = setor.trim().toUpperCase();
  const contato = useQuery({
    queryKey: ["dp-contato", empresaId, modulo, setorNorm],
    enabled: aberta && !!empresaId,
    queryFn: () => buscarContato({ empresa_id: empresaId, modulo, departamento: setorNorm }),
  });
  const [email, setEmail] = useState<string | null>(null); // null = ainda não editado: mostra o cadastrado
  const emailAtual = email ?? contato.data?.emails ?? "";

  /** Última competência da empresa no setor (base para copiar funcionários e rubricas). */
  const ultimaDe = (emp: string, set: string) => competencias
    .filter((c) => c.empresa_id === emp && c.departamento === set.trim().toUpperCase())
    .sort(ordenar)[0];
  const ultima = useMemo(() => ultimaDe(empresaId, setor), [competencias, empresaId, setor]); // eslint-disable-line react-hooks/exhaustive-deps
  const setoresDaEmpresa = useMemo(
    () => [...new Set(competencias.filter((c) => c.empresa_id === empresaId && c.departamento).map((c) => c.departamento))].sort(),
    [competencias, empresaId],
  );

  const sugerir = (emp: string, set: string) => {
    const ult = ultimaDe(emp, set);
    setComp(proximaCompetencia(ult?.competencia));
    setOrigem(ult ? "copiar" : "branco");
  };

  // A janela é aberta pelo pai (botão "Nova competência" ou "+ Competência" dentro da empresa):
  // prepara o formulário toda vez que abre, já com a empresa de onde veio.
  const [trocarEmpresa, setTrocarEmpresa] = useState(false);
  useEffect(() => {
    if (!aberta) return;
    const emp = empresaInicial ?? "";
    setEmpresaId(emp); setFiltro(""); setSetor(""); setArquivo(null); setEmail(null); setTrocarEmpresa(false);
    sugerir(emp, "");
  }, [aberta, empresaInicial]); // eslint-disable-line react-hooks/exhaustive-deps
  const abrir = (o: boolean) => onOpenChange(o);
  const empresaFixa = !!empresaInicial && empresaId === empresaInicial && !trocarEmpresa;
  const nomeEmpresa = empresas.find((e) => e.id === empresaId)?.razao_social;

  const empresasFiltradas = empresas.filter((e) => !filtro || e.razao_social.toLowerCase().includes(filtro.toLowerCase())).slice(0, 200);

  async function criar() {
    if (!empresaId) { toast.error("Selecione a empresa."); return; }
    if (!competenciaValida(comp)) { toast.error("Competência inválida. Use MM/AAAA."); return; }
    if ((origem === "excel" || origem === "relacao" || origem === "livre") && !arquivo) { toast.error("Selecione o arquivo."); return; }
    if (origem === "livre" && !livre?.planilha) { toast.error(livre?.problemas[0] ?? "Aguarde a leitura da planilha."); return; }
    if (listaEmails(emailAtual).invalidos.length) { toast.error("E-mail do gestor inválido", { description: listaEmails(emailAtual).invalidos.join(", ") }); return; }
    setSalvando(true);
    try {
      // Lê o arquivo ANTES de criar a competência: se não der para ler, nada é criado
      let planilha: PlanilhaLida | null = null;
      let relacao: { codigo: string; nome: string }[] | null = null;
      if (origem === "excel" && arquivo) {
        try {
          planilha = await lerPlanilha(arquivo);
        } catch {
          // Não é a planilha "Relação de valores para folha": tenta como relação de funcionários
          relacao = (await lerRelacao(arquivo)).funcionarios;
          if (!relacao.length) throw new Error("Não reconheci a planilha. Use o modelo “Relação de valores para folha” ou uma relação com as colunas Código e Nome.");
        }
      } else if (origem === "livre") {
        planilha = livre!.planilha;
      } else if (origem === "relacao" && arquivo) {
        relacao = (await lerRelacao(arquivo)).funcionarios;
        if (!relacao.length) throw new Error("Nenhum funcionário encontrado no arquivo. Use a Relação de Empregados, o Extrato/Folha Mensal ou os Movimentos exportados do Domínio (PDF ou Excel).");
      }

      const { data: c, error } = await db.from("dp_folha_competencias")
        .insert({ escritorio_id: ownerUserId, empresa_id: empresaId, modulo, competencia: comp, departamento: setor.trim().toUpperCase() }).select("id").single();
      if (error) throw new Error(error.code === "23505"
        ? `Já existe a competência ${rotulo({ competencia: comp, departamento: setor.trim().toUpperCase() })} para a empresa.`
        : error.message);

      if (origem === "copiar" && ultima) {
        const [{ data: rubs }, { data: funcs }] = await Promise.all([
          db.from("dp_folha_rubricas").select("nome, codigo, posicao").eq("competencia_id", ultima.id),
          db.from("dp_folha_funcionarios").select("tipo_calculo, codigo, nome, posicao").eq("competencia_id", ultima.id),
        ]);
        if (rubs?.length) await db.from("dp_folha_rubricas").insert(rubs.map((r) => ({ ...r, competencia_id: c.id })));
        if (funcs?.length) await db.from("dp_folha_funcionarios").insert(funcs.map((f) => ({ ...f, competencia_id: c.id })));
      } else if (origem === "branco" && modulo === "vr") {
        await db.from("dp_folha_rubricas").insert({ competencia_id: c.id, nome: "VALE REFEIÇÃO", codigo: "0253", posicao: 0 });
      } else if (planilha) {
        const p = planilha;
        const { data: rubs } = await db.from("dp_folha_rubricas").insert(p.rubricas.map((r, i) => ({ ...r, posicao: i, competencia_id: c.id }))).select("id, posicao");
        const { data: funcs } = await db.from("dp_folha_funcionarios").insert(p.funcionarios.map((f, i) => ({ tipo_calculo: f.tipo_calculo, codigo: f.codigo, nome: f.nome, posicao: i, competencia_id: c.id }))).select("id, posicao");
        const lanc: { funcionario_id: string; rubrica_id: string; valor: number }[] = [];
        p.funcionarios.forEach((f, i) => f.valores.forEach((v, k) => {
          const fid = funcs?.find((x) => x.posicao === i)?.id, rid = rubs?.find((x) => x.posicao === k)?.id;
          if (v != null && fid && rid) lanc.push({ funcionario_id: fid, rubrica_id: rid, valor: v });
        }));
        if (lanc.length) await db.from("dp_folha_lancamentos").insert(lanc);
        if (p.codigoEmpresa) {
          const emp = empresas.find((e) => e.id === empresaId);
          if (emp && !emp.codigo_dominio) await db.from("empresas").update({ codigo_dominio: p.codigoEmpresa }).eq("id", empresaId);
        }
        toast.success(`Importado: ${p.funcionarios.length} funcionários e ${p.rubricas.length} rubricas`);
        // Guarda a regra de colunas para a próxima planilha desta empresa/setor
        if (origem === "livre" && livre?.salvarRegra && livre.modelo) {
          const { error: errRegra } = await db.from("dp_folha_modelos_importacao").upsert(
            { escritorio_id: ownerUserId, empresa_id: empresaId, modulo, departamento: setorNorm, ...modeloParaSalvar(livre.modelo) },
            { onConflict: "empresa_id,modulo,departamento" },
          );
          if (errRegra) toast.warning("Competência criada, mas a regra não foi salva", { description: errRegra.message });
        }
      } else if (relacao) {
        // Funcionários da relação; as rubricas vêm da competência anterior (ou VR padrão)
        if (ultima) {
          const { data: rubs } = await db.from("dp_folha_rubricas").select("nome, codigo, posicao").eq("competencia_id", ultima.id);
          if (rubs?.length) await db.from("dp_folha_rubricas").insert(rubs.map((x) => ({ ...x, competencia_id: c.id })));
        } else if (modulo === "vr") {
          await db.from("dp_folha_rubricas").insert({ competencia_id: c.id, nome: "VALE REFEIÇÃO", codigo: "0253", posicao: 0 });
        }
        const { error: errF } = await db.from("dp_folha_funcionarios")
          .insert(relacao.map((f, i) => ({ tipo_calculo: "11", codigo: f.codigo, nome: f.nome, posicao: i, competencia_id: c.id })));
        if (errF) toast.error("Competência criada, mas os funcionários não foram gravados", { description: errF.message });
        else toast.success(`Importado: ${relacao.length} funcionários`);
      }

      // E-mail do responsável no cliente (só grava se mudou)
      if (emailAtual.trim() !== (contato.data?.emails ?? "")) {
        const erroEmail = await salvarContato({ empresa_id: empresaId, modulo, departamento: setorNorm }, ownerUserId, emailAtual);
        if (erroEmail) toast.error("Competência criada, mas o e-mail do gestor não foi salvo", { description: erroEmail });
        qc.invalidateQueries({ queryKey: ["dp-contato"] });
      }
      qc.invalidateQueries({ queryKey: ["dp-competencias", modulo] });
      qc.invalidateQueries({ queryKey: ["dp-empresas"] });
      onOpenChange(false);
      onCriada(c.id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={aberta} onOpenChange={abrir}>
      <DialogContent className={`max-h-[90vh] overflow-y-auto ${origem === "livre" ? "max-w-3xl" : "max-w-lg"}`}>
        <DialogHeader><DialogTitle>Nova competência — {modulo === "vr" ? "VR" : "Variáveis"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Empresa</Label>
            {empresaFixa ? (
              <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2 font-medium"><Building2 className="h-4 w-4 shrink-0 text-primary" /><span className="truncate">{nomeEmpresa ?? "Empresa selecionada"}</span></span>
                <Button type="button" variant="link" size="sm" className="h-auto shrink-0 px-0 text-xs" onClick={() => setTrocarEmpresa(true)}>Trocar</Button>
              </div>
            ) : (<>
            <Select value={empresaId} onValueChange={(v) => {
              setEmpresaId(v); setSetor(""); setEmail(null);
              sugerir(v, "");
            }}>
              <SelectTrigger><SelectValue placeholder="Selecione a empresa" /></SelectTrigger>
              <SelectContent>
                <div className="p-1"><Input placeholder="Filtrar…" value={filtro} onChange={(e) => setFiltro(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="h-8" /></div>
                {empresasFiltradas.map((e) => <SelectItem key={e.id} value={e.id}>{e.razao_social}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">As empresas vêm do cadastro em Configuração → Empresas.</p>
            </>)}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nova-setor">Setor / departamento do cliente <span className="font-normal text-muted-foreground">(opcional)</span></Label>
            <Input id="nova-setor" list="setores-empresa" value={setor} placeholder="Ex.: LOJA CENTRO, ADMINISTRATIVO"
              onChange={(e) => { setSetor(e.target.value); setEmail(null); sugerir(empresaId, e.target.value); }} />
            <datalist id="setores-empresa">{setoresDaEmpresa.map((s) => <option key={s} value={s} />)}</datalist>
            <p className="text-xs text-muted-foreground">Use quando a empresa tiver mais de uma planilha no mesmo mês. Cada setor tem seu próprio link para o cliente.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Competência (MM/AAAA)</Label>
            <Input value={comp} onChange={(e) => setComp(e.target.value)} placeholder="11/2026" />
          </div>
          <div className="space-y-1.5">
            <Label>Montar planilha a partir de</Label>
            <Select value={origem} onValueChange={(v) => { setOrigem(v as Origem); setArquivo(null); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ultima && <SelectItem value="copiar">Copiar funcionários e rubricas de {rotulo(ultima)}</SelectItem>}
                <SelectItem value="branco">Planilha em branco</SelectItem>
                <SelectItem value="relacao">Importar relação de funcionários do Domínio (PDF ou Excel)</SelectItem>
                <SelectItem value="excel">Importar planilha “Relação de valores para folha” (Excel)</SelectItem>
                <SelectItem value="livre">Importar planilha do cliente, escolhendo as colunas (Excel)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {(origem === "excel" || origem === "relacao" || origem === "livre") && (
            <div className="space-y-1">
              <Input type="file" accept={origem === "relacao" ? ".pdf,application/pdf,.xls,.xlsx,.csv" : ".xls,.xlsx,.csv"} onChange={(e) => { setArquivo(e.target.files?.[0] ?? null); setLivre(null); }} />
              {origem === "livre" && !arquivo && (
                <p className="text-xs text-muted-foreground">A planilha pode vir do jeito que o cliente manda: você diz o que é cada coluna e a regra fica salva para esta empresa.</p>
              )}
              {origem === "livre" && arquivo && (
                <ImportarPlanilhaLivre arquivo={arquivo} modulo={modulo} empresaId={empresaId} departamento={setorNorm} onChange={setLivre} />
              )}
              {origem === "relacao" && (
                <p className="text-xs text-muted-foreground">
                  Serve a Relação de Empregados, o Extrato/Folha Mensal ou os Movimentos de uma rubrica (VR, VT…), exportados do Domínio em PDF ou Excel.
                  {ultima ? ` As rubricas são copiadas de ${rotulo(ultima)}.` : ""}
                </p>
              )}
            </div>
          )}
          <div className="space-y-1.5 rounded-md border border-primary/30 bg-primary/5 p-3">
            <Label htmlFor="nova-email">E-mail do gestor da empresa</Label>
            <Input id="nova-email" type="text" inputMode="email" placeholder="gestor@empresa.com.br" value={emailAtual}
              disabled={!empresaId || contato.isLoading} onChange={(e) => setEmail(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              {modulo === "vr"
                ? "Recebe a planilha de VR em anexo quando o DP clicar em “Enviar ao cliente”."
                : "Recebe o link “Clique aqui para informar” quando o DP clicar em “Enviar ao cliente”, preenche e confirma."}
              {" "}Vale para todas as competências desta empresa{setorNorm ? ` (setor ${setorNorm})` : ""}. Separe vários com vírgula.
            </p>
          </div>
          <div className="rounded-md border p-3 text-sm">
            <p><span className="text-muted-foreground">Responsável pela criação:</span> <b>{user?.email ?? "—"}</b></p>
            {modulo === "variaveis" && (
              <p className="text-xs text-muted-foreground">Recebe o e-mail de que a informação foi validada quando o gestor confirmar.</p>
            )}
          </div>
          <Button className="w-full" onClick={criar} disabled={salvando}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Criar competência
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

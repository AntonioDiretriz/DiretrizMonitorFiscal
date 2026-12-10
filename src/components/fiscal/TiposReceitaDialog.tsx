import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Pencil, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import { regraDoTipo, type TipoReceita } from "@/lib/fiscal/lucro-presumido";

const MODELOS = [
  { id: "servico", label: "Serviços, royalties, cessão de direitos (32% / 32%)", irpj: "32", csll: "32" },
  { id: "comercio", label: "Comércio e indústria (8% / 12%)", irpj: "8", csll: "12" },
  { id: "passageiros", label: "Transporte de passageiros (16% / 12%)", irpj: "16", csll: "12" },
  { id: "combustivel", label: "Revenda de combustíveis (1,6% / 12%)", irpj: "1,6", csll: "12" },
  { id: "integral", label: "Entra integral na base (100% / 100%)", irpj: "100", csll: "100" },
];
type Form = { id: string | null; nome: string; irpj: string; csll: string; incide_pis: boolean; incide_cofins: boolean; incide_iss: boolean; ativo: boolean };
const NOVO: Form = { id: null, nome: "", irpj: "32", csll: "32", incide_pis: true, incide_cofins: true, incide_iss: true, ativo: true };

const fracao = (s: string) => {
  const n = Number(s.trim().replace(",", "."));
  return s.trim() && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 1e6) / 1e8 : null;
};
const texto = (v: number) => (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 4, useGrouping: false });

/** Cadastro dos tipos de receita (nome + regra) e escolha dos que a empresa usa. */
export function TiposReceitaDialog({ aberto, onOpenChange, tipos, emUso, onUsar }: {
  aberto: boolean; onOpenChange: (o: boolean) => void; tipos: TipoReceita[]; emUso: string[]; onUsar: (t: TipoReceita) => void;
}) {
  const qc = useQueryClient();
  const { ownerUserId } = useAuth();
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const abrir = (o: boolean) => { if (!o) setForm(null); onOpenChange(o); };
  const irpj = form ? fracao(form.irpj) : null, csll = form ? fracao(form.csll) : null;

  async function salvar() {
    if (!form || !ownerUserId) return;
    const nome = form.nome.trim();
    if (!nome) { toast.error("Informe o nome do tipo de receita."); return; }
    if (irpj === null || csll === null) { toast.error("As presunções devem estar entre 0 e 100%."); return; }
    setSalvando(true);
    const regra = { nome, presuncao_irpj: irpj, presuncao_csll: csll, incide_pis: form.incide_pis, incide_cofins: form.incide_cofins, incide_iss: form.incide_iss, ativo: form.ativo };
    const q = form.id
      ? db.from("fiscal_tipos_receita").update({ ...regra, updated_at: new Date().toISOString() }).eq("id", form.id)
      : db.from("fiscal_tipos_receita").insert({ ...regra, escritorio_id: ownerUserId });
    const { data, error } = await q.select("id").single();
    setSalvando(false);
    if (error) { toast.error(error.code === "23505" ? "Já existe um tipo de receita com esse nome." : error.message); return; }
    const novo = !form.id;
    setForm(null);
    await qc.invalidateQueries({ queryKey: ["fiscal-tipos-receita"] });
    qc.invalidateQueries({ queryKey: ["fiscal-apuracao-ano"] });
    qc.invalidateQueries({ queryKey: ["dashboard-lp"] });
    toast.success(novo ? "Tipo de receita criado" : "Regra atualizada");
    if (novo) { onUsar({ ...regra, id: data.id }); abrir(false); }
  }

  return (
    <Dialog open={aberto} onOpenChange={abrir}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{form ? (form.id ? "Editar tipo de receita" : "Novo tipo de receita") : "Tipos de receita"}</DialogTitle>
          <DialogDescription>
            {form?.id ? "A nova regra passa a valer em todas as empresas e meses que usam este tipo, inclusive os já lançados."
              : "Cada tipo tem sua presunção e os impostos que incidem. O cadastro vale para todas as empresas."}
          </DialogDescription>
        </DialogHeader>

        {!form ? (
          <div className="space-y-3">
            <div className="divide-y rounded-md border">
              {tipos.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nenhum tipo cadastrado ainda.</p>}
              {tipos.map((t) => (
                <div key={t.id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium">{t.nome}{!t.ativo && <Badge variant="outline">Inativo</Badge>}</p>
                    <p className="text-xs text-muted-foreground">{regraDoTipo(t)}</p>
                  </div>
                  <Button size="icon" variant="ghost" title={`Editar ${t.nome}`} aria-label={`Editar ${t.nome}`}
                    onClick={() => setForm({ ...t, irpj: texto(t.presuncao_irpj), csll: texto(t.presuncao_csll) })}><Pencil className="h-4 w-4" /></Button>
                  {emUso.includes(t.id) ? <span className="w-32 text-center text-xs text-muted-foreground">Já na apuração</span>
                    : <Button size="sm" variant="outline" className="w-32" disabled={!t.ativo} onClick={() => { onUsar(t); abrir(false); }}>Usar na empresa</Button>}
                </div>
              ))}
            </div>
            <Button onClick={() => setForm(NOVO)}><Plus className="mr-2 h-4 w-4" />Novo tipo de receita</Button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
            <div className="space-y-1.5">
              <Label htmlFor="tipo-nome">Nome</Label>
              <Input id="tipo-nome" autoFocus placeholder="Ex.: Royalties" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Preencher presunção a partir de</Label>
              <Select value={MODELOS.find((m) => fracao(m.irpj) === irpj && fracao(m.csll) === csll)?.id ?? ""}
                onValueChange={(id) => { const m = MODELOS.find((x) => x.id === id)!; setForm({ ...form, irpj: m.irpj, csll: m.csll }); }}>
                <SelectTrigger aria-label="Modelo de presunção"><SelectValue placeholder="Percentual personalizado" /></SelectTrigger>
                <SelectContent>{MODELOS.map((m) => <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5"><Label htmlFor="tipo-irpj">Presunção IRPJ (%)</Label><Input id="tipo-irpj" inputMode="decimal" value={form.irpj} onChange={(e) => setForm({ ...form, irpj: e.target.value })} /></div>
              <div className="space-y-1.5"><Label htmlFor="tipo-csll">Presunção CSLL (%)</Label><Input id="tipo-csll" inputMode="decimal" value={form.csll} onChange={(e) => setForm({ ...form, csll: e.target.value })} /></div>
            </div>
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
              {([["incide_pis", "Incide PIS (0,65%)"], ["incide_cofins", "Incide COFINS (3%)"], ["incide_iss", "Incide ISS"]] as const).map(([k, l]) => (
                <label key={k} className="flex items-center gap-2 text-sm"><Switch checked={form[k]} onCheckedChange={(v) => setForm({ ...form, [k]: v })} />{l}</label>
              ))}
            </div>
            {form.id && <label className="flex items-center gap-2 text-sm"><Switch checked={form.ativo} onCheckedChange={(v) => setForm({ ...form, ativo: v })} />Disponível para novas apurações</label>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>Voltar</Button>
              <Button type="submit" disabled={salvando}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{form.id ? "Salvar regra" : "Criar e usar na empresa"}</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import { db } from "@/lib/dp/db";
import {
  CAMPOS_ENTRADA, MESES, RECEITAS_FIXAS, competencia, regraVigente, textoRegra, trechosDaRegra, type ConfigLP, type TipoReceita,
} from "@/lib/fiscal/lucro-presumido";

type Form = { receita: string; mes: number; todas: boolean; irpj: string; csll: string; pis: string; cofins: string; iss: string; issEmpresa: boolean };
const txt = (v: number) => (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 6, useGrouping: false });
const fracao = (s: string) => {
  const n = Number(s.trim().replace(",", "."));
  return s.trim() && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 1e8) / 1e10 : null;
};
const rotuloInicio = (c: string) => `${MESES[Number(c.slice(5)) - 1]}/${c.slice(0, 4)}`;

/** Regras de cada receita da empresa: percentuais abertos, com o mês em que passam a valer. */
export function RegrasDialog({ aberto, onOpenChange, empresaId, ano, iss, tipos, cfg, receitaInicial }: {
  aberto: boolean; onOpenChange: (o: boolean) => void; empresaId: string; ano: number; iss: number; tipos: TipoReceita[]; cfg: ConfigLP; receitaInicial: string | null;
}) {
  const qc = useQueryClient();
  const { ownerUserId } = useAuth();
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [abriuCom, setAbriuCom] = useState<string | null>(null);

  const receitas = [...RECEITAS_FIXAS.map((k) => ({ id: k as string, nome: CAMPOS_ENTRADA.find((c) => c.key === k)!.label as string })), ...tipos.map((t) => ({ id: t.id, nome: t.nome }))];
  const nome = (id: string) => receitas.find((r) => r.id === id)?.nome ?? "Tipo não usado nesta empresa";
  const doForm = (receita: string, mes: number): Form => {
    const r = regraVigente(receita, mes, tipos, iss, cfg);
    return { receita, mes, todas: false, irpj: txt(r.irpj), csll: txt(r.csll), pis: txt(r.pis), cofins: txt(r.cofins), iss: txt(r.iss), issEmpresa: r.iss > 0 && Math.abs(r.iss - iss) < 1e-9 };
  };
  // Aberto pelo lápis de uma receita: já entra na edição dela
  const chave = aberto ? receitaInicial ?? "lista" : null;
  if (chave !== abriuCom) {
    setAbriuCom(chave);
    setForm(aberto && receitaInicial ? doForm(receitaInicial, 0) : null);
  }

  const atualizar = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["fiscal-regras"] }), qc.invalidateQueries({ queryKey: ["fiscal-config-lp", empresaId] }),
    qc.invalidateQueries({ queryKey: ["fiscal-apuracao-ano"] }), qc.invalidateQueries({ queryKey: ["dashboard-lp"] }),
  ]);

  async function salvar() {
    if (!form) return;
    const v = { irpj: fracao(form.irpj), csll: fracao(form.csll), pis: fracao(form.pis), cofins: fracao(form.cofins), iss: form.issEmpresa ? 0 : fracao(form.iss) };
    if (Object.values(v).some((x) => x === null)) { toast.error("Preencha todos os percentuais, de 0 a 100. Use 0 se o imposto não incide."); return; }
    if (form.todas && !window.confirm(`Aplicar esta regra de "${nome(form.receita)}" a TODAS as empresas, a partir de ${MESES[form.mes]}/${ano}? Só não muda quem tem regra própria.`)) return;
    setSalvando(true);
    const empresa_id = form.todas ? null : empresaId;
    const inicio = competencia(ano, form.mes);
    const linha = {
      escritorio_id: ownerUserId, empresa_id, receita: form.receita, inicio, presuncao_irpj: v.irpj, presuncao_csll: v.csll,
      aliquota_pis: v.pis, aliquota_cofins: v.cofins, aliquota_iss: form.issEmpresa ? null : v.iss, updated_at: new Date().toISOString(),
    };
    const atual = cfg.regras?.find((r) => r.receita === form.receita && r.inicio === inicio && r.empresa_id === empresa_id);
    const { error } = atual ? await db.from("fiscal_regras_receita").update(linha).eq("id", atual.id) : await db.from("fiscal_regras_receita").insert(linha);
    setSalvando(false);
    if (error) { toast.error("Não foi possível salvar a regra", { description: error.message }); return; }
    await atualizar();
    toast.success("Regra salva. A apuração já foi recalculada.");
    setForm(null);
  }
  async function excluir(id: string) {
    if (!window.confirm("Excluir esta regra? Volta a valer a regra anterior ou a padrão.")) return;
    const { error } = await db.from("fiscal_regras_receita").delete().eq("id", id);
    if (error) { toast.error(error.message); return; }
    await atualizar();
  }
  async function opcao(k: "majora_irpj" | "majora_csll", v: boolean) {
    const { error } = await db.from("fiscal_config_lp").upsert({
      escritorio_id: ownerUserId, empresa_id: empresaId, majora_irpj: cfg.majoraIrpj !== false, majora_csll: !!cfg.majoraCsll, [k]: v, updated_at: new Date().toISOString(),
    }, { onConflict: "empresa_id" });
    if (error) { toast.error(error.message); return; }
    await atualizar();
  }

  const campo = (k: "irpj" | "csll" | "pis" | "cofins", rotulo: string) => (
    <div className="space-y-1.5"><Label htmlFor={`regra-${k}`}>{rotulo}</Label>
      <Input id={`regra-${k}`} inputMode="decimal" value={form![k]} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} /></div>
  );
  return (
    <Dialog open={aberto} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{form ? `Regra de ${nome(form.receita)}` : "Regras de cálculo"}</DialogTitle>
          <DialogDescription>{form ? "Os percentuais valem do mês escolhido em diante, até haver outra regra." : `Percentuais usados nesta empresa em ${ano}. Clique no lápis para mudar.`}</DialogDescription>
        </DialogHeader>
        {form ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
            <div className="space-y-1.5">
              <Label>Vale a partir de</Label>
              <Select value={String(form.mes)} onValueChange={(m) => setForm({ ...form, mes: Number(m) })}>
                <SelectTrigger className="w-40" aria-label="Mês de início"><SelectValue /></SelectTrigger>
                <SelectContent>{MESES.map((m, i) => <SelectItem key={m} value={String(i)}>{m}/{ano}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {campo("irpj", "Presunção IRPJ (%)")}{campo("csll", "Presunção CSLL (%)")}{campo("pis", "PIS (%)")}{campo("cofins", "COFINS (%)")}
            </div>
            <div className="space-y-2 rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm"><Switch checked={form.issEmpresa} onCheckedChange={(v) => setForm({ ...form, issEmpresa: v })} />Usar o ISS da empresa ({txt(iss)}%)</label>
              {!form.issEmpresa && <div className="space-y-1.5"><Label htmlFor="regra-iss">ISS (%)</Label><Input id="regra-iss" className="w-40" inputMode="decimal" value={form.iss} onChange={(e) => setForm({ ...form, iss: e.target.value })} /></div>}
            </div>
            <label className="flex items-center gap-2 text-sm"><Switch checked={form.todas} onCheckedChange={(v) => setForm({ ...form, todas: v })} />Aplicar a todas as empresas do escritório</label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>Voltar</Button>
              <Button type="submit" disabled={salvando}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar regra</Button>
            </div>
          </form>
        ) : (
          <div className="space-y-5">
            <div className="divide-y rounded-md border">
              {receitas.map((r) => (
                <div key={r.id} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1"><p className="text-sm font-medium">{r.nome}</p><TrechosRegra receita={r.id} tipos={tipos} iss={iss} cfg={cfg} /></div>
                  <Button size="icon" variant="ghost" aria-label={`Mudar regra de ${r.nome}`} title="Mudar regra" onClick={() => setForm(doForm(r.id, 0))}><Pencil className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>
            {!!cfg.regras?.length && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Regras gravadas</p>
                <div className="divide-y rounded-md border">
                  {[...cfg.regras].sort((a, b) => nome(a.receita).localeCompare(nome(b.receita)) || a.inicio.localeCompare(b.inicio)).map((r) => (
                    <div key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1">{nome(r.receita)} <span className="text-muted-foreground">desde {rotuloInicio(r.inicio)}</span></span>
                      <Badge variant="outline">{r.empresa_id ? "Esta empresa" : "Todas as empresas"}</Badge>
                      <Button size="icon" variant="ghost" aria-label="Excluir regra" onClick={() => excluir(r.id)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-3 rounded-md border p-3">
              <p className="text-sm font-medium">Acréscimo de 10% na presunção sobre o que passa de R$ 1,25 milhão no trimestre (LC 224/2025)</p>
              <label className="flex items-center gap-2 text-sm"><Switch checked={cfg.majoraIrpj !== false} onCheckedChange={(v) => opcao("majora_irpj", v)} />IRPJ, desde janeiro/2026</label>
              <label className="flex items-center gap-2 text-sm"><Switch checked={!!cfg.majoraCsll} onCheckedChange={(v) => opcao("majora_csll", v)} />CSLL, desde abril/2026</label>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Regra em vigor; se mudou durante o ano, um trecho por linha. */
export function TrechosRegra({ receita, tipos, iss, cfg }: { receita: string; tipos: TipoReceita[]; iss: number; cfg: ConfigLP }) {
  const t = trechosDaRegra(receita, tipos, iss, cfg);
  return <>{t.map((x) => (
    <span key={x.de} className="block text-xs font-normal text-muted-foreground">
      {t.length > 1 && <b>{x.de === x.ate ? MESES[x.de] : `${MESES[x.de]} a ${MESES[x.ate]}`}: </b>}{textoRegra(x.regra)}
    </span>
  ))}</>;
}

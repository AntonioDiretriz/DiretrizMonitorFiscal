import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { db as supabase } from "@/lib/dp/db";
import { formatCNPJ } from "@/lib/fronteira/format";
import {
  erroDaCopia, mesmoGrupo, ordenarOrigens, perfilCopiado, vespera, type PerfilOrigem,
} from "@/lib/fronteira/copiar-perfil";
import { chaveVinculos, classificarNcmsAutomatico, copiarVinculosDe, useEmpresas } from "../ncm-calculo/dados";

/**
 * Copia o perfil fiscal vigente de outra empresa (com as montadoras) e, se marcado, os NCMs e
 * cálculos. Pensado para as filiais: configura a matriz uma vez e replica.
 */
export function CopiarPerfilDialog({
  empresaId,
  vigenteInicio,
  trigger,
}: {
  empresaId: string;
  /** Início do perfil vigente desta empresa (null se não tiver). */
  vigenteInicio: string | null;
  trigger?: React.ReactNode;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [origemId, setOrigemId] = useState("");
  const [inicio, setInicio] = useState("");
  const [comNcms, setComNcms] = useState(true);
  const [copiando, setCopiando] = useState(false);
  const { data: empresas = [] } = useEmpresas();

  const { data: perfis = [] } = useQuery({
    queryKey: ["ff-perfis-vigentes-copia"],
    enabled: open,
    queryFn: async (): Promise<PerfilOrigem[]> => {
      const { data, error } = await supabase
        .from("ff_perfis_fiscais")
        .select("empresa_id, vigencia_inicio, cnae, porte, regime, aliquota_interna_default, sistematicas_especiais, flags")
        .is("vigencia_fim", null);
      if (error) throw error;
      return (data ?? []) as unknown as PerfilOrigem[];
    },
  });

  const perfilPorEmpresa = useMemo(() => new Map(perfis.map((p) => [p.empresa_id, p])), [perfis]);
  const destino = empresas.find((e) => e.id === empresaId) ?? null;
  const origens = useMemo(
    () => ordenarOrigens(empresas.filter((e) => perfilPorEmpresa.has(e.id)), destino),
    [empresas, perfilPorEmpresa, destino],
  );
  const origem = origemId ? (perfilPorEmpresa.get(origemId) ?? null) : null;
  const erro = origem ? erroDaCopia(inicio, vigenteInicio) : null;

  function escolher(id: string) {
    setOrigemId(id);
    const p = perfilPorEmpresa.get(id);
    // Começa junto com o perfil da origem, ou no dia seguinte ao vigente desta empresa.
    if (p) setInicio(vigenteInicio && p.vigencia_inicio <= vigenteInicio ? diaSeguinte(vigenteInicio) : p.vigencia_inicio);
  }

  async function copiar() {
    if (!origem || erro) return;
    setCopiando(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      if (vigenteInicio) {
        const { error } = await supabase
          .from("ff_perfis_fiscais")
          .update({ vigencia_fim: vespera(inicio) })
          .eq("empresa_id", empresaId)
          .is("vigencia_fim", null);
        if (error) throw error;
      }
      const { error } = await supabase
        .from("ff_perfis_fiscais")
        .insert([{ ...perfilCopiado(origem, empresaId, inicio), created_by: userData.user?.id ?? null }]);
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["perfis-fiscais", empresaId] });
      await qc.invalidateQueries({ queryKey: ["perfil-fiscal", empresaId] });
      await qc.invalidateQueries({ queryKey: ["ff-perfis-vigentes"] });
      toast.success("Perfil fiscal copiado");

      if (comNcms) {
        const { copiados, falhas } = await copiarVinculosDe(empresaId, origemId);
        await qc.invalidateQueries({ queryKey: chaveVinculos(empresaId) });
        if (copiados > 0) toast.success(`${copiados} NCM(s) copiados`);
        if (falhas.length > 0)
          toast.error(`${falhas.length} NCM(s) não foram copiados`, { description: falhas.slice(0, 8).join("\n") });
      }
      // O que ainda ficou pendente recebe o cálculo das empresas do mesmo regime.
      const automaticos = await classificarNcmsAutomatico(empresaId);
      if (automaticos > 0) {
        await qc.invalidateQueries({ queryKey: chaveVinculos(empresaId) });
        toast.info(`${automaticos} NCM(s) classificado(s) automaticamente`);
      }
      setOpen(false);
      setOrigemId("");
    } catch (e) {
      toast.error("Erro ao copiar o perfil", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setCopiando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="outline">
            <Copy className="mr-1.5 h-3.5 w-3.5" /> Copiar de outra empresa
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copiar perfil fiscal de outra empresa</DialogTitle>
          <DialogDescription>
            Copia o perfil vigente (regime, porte, CNAE, benefícios e montadoras). Útil para as
            filiais: a matriz e as filiais aparecem primeiro.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Empresa de origem</Label>
            <Select value={origemId} onValueChange={escolher}>
              <SelectTrigger>
                <SelectValue placeholder="Selecione a empresa..." />
              </SelectTrigger>
              <SelectContent>
                {origens.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.razao_social}
                    {e.cnpj ? ` · ${formatCNPJ(e.cnpj)}` : ""}
                    {mesmoGrupo(e.cnpj, destino?.cnpj) ? " · mesmo grupo" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {origens.length === 0 && (
              <p className="text-xs text-muted-foreground">Nenhuma outra empresa tem perfil fiscal vigente.</p>
            )}
          </div>
          {origem && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="copia-inicio">Vale a partir de</Label>
                <Input id="copia-inicio" type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} className="max-w-[12rem]" />
                {vigenteInicio && !erro && (
                  <p className="text-xs text-muted-foreground">
                    O perfil atual desta empresa termina na véspera dessa data e fica no histórico.
                  </p>
                )}
                {erro && <p className="text-xs text-destructive">{erro}</p>}
              </div>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <Checkbox checked={comNcms} onCheckedChange={(v) => setComNcms(v === true)} className="mt-0.5" />
                <span>
                  Copiar também os NCMs e cálculos
                  <span className="block text-xs text-muted-foreground">
                    Com as MVAs. Os NCMs que esta empresa já tem não são alterados.
                  </span>
                </span>
              </label>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button onClick={copiar} disabled={!origem || !!erro || copiando}>
            {copiando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Copiar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Dia seguinte a uma data AAAA-MM-DD. */
function diaSeguinte(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

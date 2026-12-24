import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { parseInputNumber } from "@/lib/fronteira/logicas-calculo";
import {
  erroMvaForm,
  mvaFormVazio,
  mvaPorOrigemParaSalvar,
  type MvaForm,
} from "@/lib/fronteira/mva-origem-form";
import { MvaPorOrigemCampos } from "./MvaPorOrigemCampos";
import { formulaDoVinculo, type NcmDaEmpresa } from "@/lib/fronteira/empresa-ncm-calculo";
import type { LogicaDoItem } from "@/lib/fronteira/resolver-calculo-item";
import { chaveVinculos, hojeISO, salvarClassificacao } from "./dados";

interface Props {
  empresaId: string;
  selecionados: NcmDaEmpresa[];
  logicas: LogicaDoItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConcluido: () => void;
}

/** Aplica a mesma lógica (ou "sem cobrança") a vários NCMs da empresa. */
export function ClassificarEmLoteDialog({
  empresaId,
  selecionados,
  logicas,
  open,
  onOpenChange,
  onConcluido,
}: Props) {
  const qc = useQueryClient();
  const [modo, setModo] = useState<"CLASSIFICADO" | "SEM_COBRANCA">("CLASSIFICADO");
  const [logicaId, setLogicaId] = useState("");
  const [legislacao, setLegislacao] = useState("");
  const [mva, setMva] = useState<MvaForm>(mvaFormVazio);
  const [aliqInterna, setAliqInterna] = useState("");
  const [fundamento, setFundamento] = useState("");
  const [aPartirDe, setAPartirDe] = useState(hojeISO());
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (open) setAPartirDe(hojeISO());
  }, [open]);

  const logica = logicas.find((l) => l.id === logicaId);
  const formula = logica ? formulaDoVinculo(logica, null) : null;
  const jaClassificados = selecionados.filter((s) => s.atual.status !== "A_CLASSIFICAR").length;

  const erro =
    modo === "SEM_COBRANCA"
      ? fundamento.trim()
        ? null
        : "Informe o fundamento da não cobrança."
      : !logica
        ? "Escolha a lógica de cálculo."
        : formula === "ST_PESO_LEGISLACAO" && !(parseInputNumber(legislacao) > 0)
          ? "Informe o valor da legislação (R$/kg)."
          : formula === "ST_DESTINATARIO" && erroMvaForm(mva)
            ? erroMvaForm(mva)
            : aliqInterna && !(parseInputNumber(aliqInterna) > 0)
              ? "Alíquota interna inválida."
              : null;

  async function aplicar() {
    if (erro) return;
    setSalvando(true);
    const parametros: Record<string, unknown> = {};
    if (formula === "ST_PESO_LEGISLACAO")
      parametros.legislacao_valor = parseInputNumber(legislacao);
    const mvas = formula === "ST_DESTINATARIO" ? mvaPorOrigemParaSalvar(mva) : null;
    if (mvas) parametros.mva_por_origem = mvas;
    if (formula === "ST_DESTINATARIO" && aliqInterna)
      parametros.aliquota_interna = parseInputNumber(aliqInterna);
    const falhas: string[] = [];
    for (const s of selecionados) {
      try {
        await salvarClassificacao(empresaId, s.ncm, s.atual.descricao_produto ?? null, s.atual, {
          status: modo,
          logicaId: modo === "CLASSIFICADO" ? logicaId : null,
          parametros,
          fundamento: modo === "SEM_COBRANCA" ? fundamento.trim() : null,
          aPartirDe,
        });
      } catch (e) {
        falhas.push(`${s.ncm}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    await qc.invalidateQueries({ queryKey: chaveVinculos(empresaId) });
    setSalvando(false);
    const ok = selecionados.length - falhas.length;
    if (ok > 0) toast.success(`${ok} NCM(s) classificados`);
    if (falhas.length > 0)
      toast.error(`${falhas.length} NCM(s) não foram salvos`, { description: falhas.join("\n") });
    onOpenChange(false);
    onConcluido();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Classificar {selecionados.length} NCM(s)</DialogTitle>
          <DialogDescription className="font-mono text-xs">
            {selecionados.map((s) => s.ncm).join(", ")}
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={salvando} className="space-y-4">
          <RadioGroup
            value={modo}
            onValueChange={(v) => setModo(v as typeof modo)}
            className="flex flex-wrap gap-4"
          >
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <RadioGroupItem value="CLASSIFICADO" /> Calcular com uma lógica
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <RadioGroupItem value="SEM_COBRANCA" /> Sem cobrança
            </label>
          </RadioGroup>
          {modo === "CLASSIFICADO" ? (
            <>
              <div className="space-y-1.5">
                <Label>Lógica de cálculo</Label>
                <Select value={logicaId} onValueChange={setLogicaId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione a lógica..." />
                  </SelectTrigger>
                  <SelectContent>
                    {logicas
                      .filter((l) => l.ativa !== false)
                      .map((l) => (
                        <SelectItem key={l.id} value={l.id}>
                          {l.nome}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              {formula === "ST_PESO_LEGISLACAO" && (
                <div className="space-y-1.5">
                  <Label htmlFor="lote-legislacao">Valor da legislação (R$/kg) para todos</Label>
                  <Input
                    id="lote-legislacao"
                    inputMode="decimal"
                    value={legislacao}
                    onChange={(e) => setLegislacao(e.target.value)}
                  />
                </div>
              )}
              {formula === "ST_DESTINATARIO" && (
                <div className="space-y-3">
                  <div className="max-w-[12rem] space-y-1.5">
                    <Label htmlFor="lote-aliq">Alíquota interna (%)</Label>
                    <Input
                      id="lote-aliq"
                      inputMode="decimal"
                      value={aliqInterna}
                      onChange={(e) => setAliqInterna(e.target.value)}
                      placeholder="Regra geral"
                    />
                  </div>
                  <MvaPorOrigemCampos
                    idPrefixo="lote-mva"
                    valor={mva}
                    onChange={setMva}
                    aliqInterna={aliqInterna}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="lote-fundamento">Fundamento da não cobrança</Label>
              <Textarea
                id="lote-fundamento"
                rows={2}
                value={fundamento}
                onChange={(e) => setFundamento(e.target.value)}
              />
            </div>
          )}
          {jaClassificados > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="lote-inicio">Nova vigência a partir de</Label>
              <Input
                id="lote-inicio"
                type="date"
                value={aPartirDe}
                onChange={(e) => setAPartirDe(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {jaClassificados} NCM(s) já estão classificados: o vínculo atual termina no dia
                anterior e o novo começa nesta data. Os NCMs "A classificar" são classificados desde
                a data em que apareceram.
              </p>
            </div>
          )}
        </fieldset>
        <DialogFooter className="items-center gap-2">
          {erro && <p className="mr-auto text-xs text-muted-foreground">{erro}</p>}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={aplicar} disabled={!!erro || salvando}>
            {salvando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Aplicar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

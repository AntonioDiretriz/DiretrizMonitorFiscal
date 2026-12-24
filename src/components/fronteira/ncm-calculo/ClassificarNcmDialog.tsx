import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Lightbulb, Loader2, Pencil, X } from "lucide-react";
import { validarVigencia } from "@/lib/fronteira/vigencia-ncm";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
import { FluxoEditor } from "@/components/fronteira/calculos/FluxoEditor";
import { useUserRole } from "@/components/fronteira/compat";
import { fluxoValido, parseFluxo, type Fluxo } from "@/lib/fronteira/fluxo-calculo";
import { parseInputNumber } from "@/lib/fronteira/logicas-calculo";
import {
  erroMvaForm,
  mvaFormDeParametros,
  mvaFormVazio,
  mvaPorOrigemParaSalvar,
  type MvaForm,
} from "@/lib/fronteira/mva-origem-form";
import { MvaPorOrigemCampos } from "./MvaPorOrigemCampos";
import {
  agruparPorNcm,
  formulaDoVinculo,
  resumoParametros,
  STATUS_VINCULO,
  type SugestaoNcm,
  type VinculoLinha,
} from "@/lib/fronteira/empresa-ncm-calculo";
import type { StatusVinculoNcm } from "@/lib/fronteira/resolver-calculo-item";
import {
  chaveVinculos,
  corrigirVigencia,
  fmtData,
  hojeISO,
  salvarClassificacao,
  useLogicas,
  useVinculos,
} from "./dados";

const AJUDA_FORMULA: Record<string, string> = {
  ICMS_ANTECIPADO:
    "Calculado pelo motor oficial SEFAZ-PE (antecipação) com o perfil fiscal da empresa.",
  USO_E_CONSUMO:
    "Calculado pelo motor oficial SEFAZ-PE (diferencial de alíquotas) com o perfil fiscal da empresa.",
  ST_DESTINATARIO:
    "ICMS-ST pago pelo destinatário, com a MVA e a alíquota interna deste NCM.",
  ST_PESO_LEGISLACAO: "Base = peso × valor da legislação (R$/kg) × quantidade.",
};

interface Props {
  empresaId: string;
  ncm: string;
  descricao: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Lógica mais usada para o NCM em outras empresas. */
  sugestao?: SugestaoNcm;
  onSalvo?: () => void;
}

/** Classifica um NCM da empresa (lógica + parâmetros ou sem cobrança) e mostra o histórico de vigências. */
export function ClassificarNcmDialog({
  empresaId,
  ncm,
  descricao,
  open,
  onOpenChange,
  sugestao,
  onSalvo,
}: Props) {
  const qc = useQueryClient();
  const { isAdminOrFiscal } = useUserRole();
  const { data: logicas = [] } = useLogicas();
  const { data: vinculos = [], isLoading } = useVinculos(empresaId);
  const hoje = hojeISO();
  const grupo = useMemo(
    () => agruparPorNcm(vinculos, hoje).find((g) => g.ncm === ncm) ?? null,
    [vinculos, hoje, ncm],
  );
  const atual: VinculoLinha | null = grupo?.atual ?? null;
  const ativas = logicas.filter((l) => l.ativa !== false);

  const [modo, setModo] = useState<"CLASSIFICADO" | "SEM_COBRANCA">("CLASSIFICADO");
  const [logicaId, setLogicaId] = useState("");
  const [legislacao, setLegislacao] = useState("");
  const [mva, setMva] = useState<MvaForm>(mvaFormVazio);
  const [aliqInterna, setAliqInterna] = useState("");
  const [fluxoProprio, setFluxoProprio] = useState<Fluxo | null>(null);
  const [fundamento, setFundamento] = useState("");
  const [aPartirDe, setAPartirDe] = useState(atual?.vigencia_inicio ?? hoje);
  const [salvando, setSalvando] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [edInicio, setEdInicio] = useState("");
  const [edFim, setEdFim] = useState("");
  const [salvandoVig, setSalvandoVig] = useState(false);
  const erroVig = editandoId
    ? validarVigencia(editandoId, edInicio, edFim || null, grupo?.historico ?? [])
    : null;

  async function salvarVigencia() {
    if (!editandoId || erroVig) return;
    setSalvandoVig(true);
    try {
      await corrigirVigencia(editandoId, edInicio, edFim || null);
      await qc.invalidateQueries({ queryKey: chaveVinculos(empresaId) });
      toast.success("Vigência corrigida.");
      setEditandoId(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível corrigir a vigência.");
    } finally {
      setSalvandoVig(false);
    }
  }

  function preencher(
    status: string,
    logica: string | null,
    p: Record<string, unknown>,
    fund: string | null,
  ) {
    setModo(status === "SEM_COBRANCA" ? "SEM_COBRANCA" : "CLASSIFICADO");
    setLogicaId(logica ?? "");
    setLegislacao(
      Number(p.legislacao_valor) > 0 ? String(p.legislacao_valor).replace(".", ",") : "",
    );
    setMva(mvaFormDeParametros(p));
    setAliqInterna(
      Number(p.aliquota_interna) > 0 ? String(p.aliquota_interna).replace(".", ",") : "",
    );
    const f = parseFluxo(p.fluxo);
    setFluxoProprio(fluxoValido(f) ? f : null);
    setFundamento(fund ?? "");
  }

  useEffect(() => {
    if (!open || isLoading) return;
    setAPartirDe(atual && atual.status !== "A_CLASSIFICAR" ? atual.vigencia_inicio : hoje);
    if (atual && atual.status !== "A_CLASSIFICAR") {
      preencher(atual.status, atual.logica_calculo_id, atual.parametros ?? {}, atual.fundamento);
    } else preencher("CLASSIFICADO", null, {}, null);
    // Recomeça o formulário a cada abertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isLoading, atual?.id]);

  const logica = logicas.find((l) => l.id === logicaId);
  const formulaDaLogica = logica ? formulaDoVinculo(logica, null) : null;
  const sugestaoAnterior = logicas.find(
    (l) => l.id === atual?.parametros?.sugestao_logica_id && l.ativa !== false,
  );
  const troca = !!atual && atual.status !== "A_CLASSIFICAR";
  const pedeData = !atual || troca;

  const erro = (() => {
    if (modo === "SEM_COBRANCA")
      return fundamento.trim() ? null : "Informe o fundamento da não cobrança.";
    if (!logica) return "Escolha a lógica de cálculo.";
    if (formulaDaLogica === "ST_PESO_LEGISLACAO" && !(parseInputNumber(legislacao) > 0)) {
      return "Informe o valor da legislação (R$/kg).";
    }
    if (formulaDaLogica === "ST_DESTINATARIO") {
      const e = erroMvaForm(mva);
      if (e) return e;
    }
    if (aliqInterna && !(parseInputNumber(aliqInterna) > 0)) return "Alíquota interna inválida.";
    if (fluxoProprio && !fluxoValido(fluxoProprio)) return "O fluxograma próprio está incompleto.";
    if (pedeData && !/^\d{4}-\d{2}-\d{2}$/.test(aPartirDe)) return "Informe a data de início.";
    return null;
  })();

  async function salvar() {
    if (erro) return;
    setSalvando(true);
    try {
      const parametros: Record<string, unknown> = {};
      if (formulaDaLogica === "ST_PESO_LEGISLACAO")
        parametros.legislacao_valor = parseInputNumber(legislacao);
      const mvas = formulaDaLogica === "ST_DESTINATARIO" ? mvaPorOrigemParaSalvar(mva) : null;
      if (mvas) parametros.mva_por_origem = mvas;
      if (formulaDaLogica === "ST_DESTINATARIO" && aliqInterna)
        parametros.aliquota_interna = parseInputNumber(aliqInterna);
      if (formulaDaLogica === "FLUXO_VISUAL" && fluxoProprio) parametros.fluxo = fluxoProprio;
      await salvarClassificacao(
        empresaId,
        ncm,
        descricao ?? atual?.descricao_produto ?? null,
        atual,
        {
          status: modo,
          logicaId: modo === "CLASSIFICADO" ? logicaId : null,
          parametros,
          fundamento: modo === "SEM_COBRANCA" ? fundamento.trim() : null,
          aPartirDe,
        },
      );
      await qc.invalidateQueries({ queryKey: chaveVinculos(empresaId) });
      toast.success(`NCM ${ncm} classificado`);
      onOpenChange(false);
      onSalvo?.();
    } catch (e) {
      toast.error("Não foi possível salvar", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSalvando(false);
    }
  }

  const nomeLogica = (id: string | null) => logicas.find((l) => l.id === id)?.nome ?? "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            NCM <span className="font-mono">{ncm}</span>
          </DialogTitle>
          <DialogDescription>
            {descricao || atual?.descricao_produto || "Sem descrição"}
            {ncm.length < 8 && ` · prefixo: vale para todos os NCMs que começam com ${ncm}`}
          </DialogDescription>
        </DialogHeader>

        {!isAdminOrFiscal && (
          <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
            Só administradores e fiscais podem classificar NCMs.
          </p>
        )}

        {(sugestao || sugestaoAnterior) && (
          <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
            {sugestao && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Lightbulb className="h-4 w-4 text-amber-600" />
                  Usado em {sugestao.empresas} {sugestao.empresas === 1 ? "empresa" : "empresas"}{" "}
                  como <strong>{sugestao.logicaNome}</strong>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!isAdminOrFiscal}
                  onClick={() =>
                    preencher("CLASSIFICADO", sugestao.logicaId, sugestao.parametros, null)
                  }
                >
                  Aplicar sugestão
                </Button>
              </div>
            )}
            {sugestaoAnterior && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Lightbulb className="h-4 w-4 text-amber-600" />
                  Lógica usada nas auditorias anteriores desta empresa:{" "}
                  <strong>{sugestaoAnterior.nome}</strong>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!isAdminOrFiscal}
                  onClick={() => preencher("CLASSIFICADO", sugestaoAnterior.id, {}, null)}
                >
                  Aplicar
                </Button>
              </div>
            )}
          </div>
        )}

        <fieldset disabled={!isAdminOrFiscal || salvando} className="space-y-4">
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
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>Lógica de cálculo</Label>
                <Select
                  value={logicaId}
                  onValueChange={(v) => {
                    setLogicaId(v);
                    setFluxoProprio(null);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione a lógica..." />
                  </SelectTrigger>
                  <SelectContent>
                    {ativas.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {formulaDaLogica && AJUDA_FORMULA[formulaDaLogica] && (
                  <p className="text-xs text-muted-foreground">{AJUDA_FORMULA[formulaDaLogica]}</p>
                )}
              </div>

              {formulaDaLogica === "ST_PESO_LEGISLACAO" && (
                <div className="max-w-xs space-y-1.5">
                  <Label htmlFor="legislacao">Valor da legislação (R$/kg)</Label>
                  <Input
                    id="legislacao"
                    inputMode="decimal"
                    value={legislacao}
                    onChange={(e) => setLegislacao(e.target.value)}
                  />
                </div>
              )}

              {formulaDaLogica === "ST_DESTINATARIO" && (
                <div className="space-y-3">
                  <div className="max-w-[12rem] space-y-1.5">
                    <Label htmlFor="aliq-interna">Alíquota interna (%)</Label>
                    <Input
                      id="aliq-interna"
                      inputMode="decimal"
                      value={aliqInterna}
                      onChange={(e) => setAliqInterna(e.target.value)}
                      placeholder="Regra geral"
                    />
                  </div>
                  <MvaPorOrigemCampos
                    idPrefixo="mva"
                    valor={mva}
                    onChange={setMva}
                    aliqInterna={aliqInterna}
                  />
                  <p className="text-xs text-muted-foreground">
                    Valores deste NCM só para esta empresa. Alíquota interna em branco: vale a
                    regra geral.
                  </p>
                </div>
              )}

              {formulaDaLogica === "FLUXO_VISUAL" && logica && (
                <div className="space-y-3 rounded-md border p-3">
                  <label className="flex items-center justify-between gap-3 text-sm">
                    <span>
                      Fluxograma próprio para este NCM
                      <span className="block text-xs text-muted-foreground">
                        Desligado, vale o fluxograma da lógica.
                      </span>
                    </span>
                    <Switch
                      checked={fluxoProprio != null}
                      onCheckedChange={(v) => setFluxoProprio(v ? parseFluxo(logica.fluxo) : null)}
                    />
                  </label>
                  {fluxoProprio && <FluxoEditor fluxo={fluxoProprio} onChange={setFluxoProprio} />}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="fundamento">Fundamento da não cobrança</Label>
              <Textarea
                id="fundamento"
                rows={2}
                value={fundamento}
                onChange={(e) => setFundamento(e.target.value)}
                placeholder="Ex.: isenção prevista no Dec. 44.650/2017, art. ..."
              />
            </div>
          )}

          {pedeData && (
            <div className="max-w-xs space-y-1.5">
              <Label htmlFor="inicio">Vale a partir de</Label>
              <Input
                id="inicio"
                type="date"
                value={aPartirDe}
                onChange={(e) => setAPartirDe(e.target.value)}
              />
              {troca && atual && aPartirDe <= atual.vigencia_inicio && (
                <p className="text-xs text-muted-foreground">
                  A data é anterior ou igual ao início atual ({fmtData(atual.vigencia_inicio)}): o
                  vínculo atual é substituído por este cálculo desde {fmtData(aPartirDe)}, e a
                  vigência anterior termina no dia anterior.
                </p>
              )}
              {troca && atual && aPartirDe > atual.vigencia_inicio && (
                <p className="text-xs text-muted-foreground">
                  O vínculo atual (
                  {nomeLogica(atual.logica_calculo_id) || STATUS_VINCULO.SEM_COBRANCA}) passa a
                  terminar no dia anterior. Notas emitidas antes de {fmtData(aPartirDe)} continuam usando o cálculo anterior.
                </p>
              )}
            </div>
          )}
        </fieldset>

        {grupo && grupo.historico.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-sm font-medium">Histórico de vigências</h4>
            <ul className="divide-y rounded-md border text-sm">
              {grupo.historico.map((v) => (
                <li
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  {editandoId === v.id ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <Input
                        type="date"
                        aria-label="Início da vigência"
                        className="h-8 w-36"
                        value={edInicio}
                        onChange={(e) => setEdInicio(e.target.value)}
                      />
                      –
                      <Input
                        type="date"
                        aria-label="Fim da vigência"
                        className="h-8 w-36"
                        value={edFim}
                        onChange={(e) => setEdFim(e.target.value)}
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Salvar vigência"
                        disabled={!!erroVig || salvandoVig}
                        onClick={salvarVigencia}
                      >
                        {salvandoVig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Cancelar edição"
                        onClick={() => setEditandoId(null)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                      {erroVig && <span className="w-full text-xs text-destructive">{erroVig}</span>}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 tabular-nums text-muted-foreground">
                      {fmtData(v.vigencia_inicio)} –{" "}
                      {v.vigencia_fim ? fmtData(v.vigencia_fim) : "em vigor"}
                      {isAdminOrFiscal && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          aria-label="Editar vigência"
                          onClick={() => {
                            setEditandoId(v.id);
                            setEdInicio(v.vigencia_inicio);
                            setEdFim(v.vigencia_fim ?? "");
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </span>
                  )}
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">
                      {STATUS_VINCULO[v.status as StatusVinculoNcm] ?? v.status}
                    </Badge>
                    {nomeLogica(v.logica_calculo_id)}
                    <span className="text-xs text-muted-foreground">{resumoParametros(v)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <DialogFooter className="items-center gap-2">
          {erro && isAdminOrFiscal && (
            <p className="mr-auto text-xs text-muted-foreground">{erro}</p>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={salvar} disabled={!isAdminOrFiscal || !!erro || salvando}>
            {salvando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {troca ? "Salvar nova vigência" : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

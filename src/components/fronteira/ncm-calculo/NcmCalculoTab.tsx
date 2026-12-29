import { useMemo, useState } from "react";
import { lerMvaPorOrigem, resumoMvaPorOrigem } from "@/lib/fronteira/mva-origem";
import { Lightbulb, ListChecks, Loader2, Plus, Search, Wand2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUserRole } from "@/components/fronteira/compat";
import { formatBRL } from "@/lib/fronteira/format";
import { cn } from "@/lib/utils";
import {
  agruparPorNcm,
  resumoParametros,
  STATUS_VINCULO,
  sugestoesPorNcm,
  totaisPorNcm,
  type NcmDaEmpresa,
} from "@/lib/fronteira/empresa-ncm-calculo";
import { descricaoPorNcm } from "@/lib/fronteira/descricao-ncm";
import type { StatusVinculoNcm } from "@/lib/fronteira/resolver-calculo-item";
import { ClassificarEmLoteDialog } from "./ClassificarEmLoteDialog";
import { ClassificarNcmDialog } from "./ClassificarNcmDialog";
import { CopiarDeEmpresaDialog } from "./CopiarDeEmpresaDialog";
import {
  chaveVinculos,
  fmtData,
  hojeISO,
  useItensDaEmpresa,
  useLogicas,
  useVinculos,
  useVinculosOutrasEmpresas,
  classificarNcmsAutomatico,
} from "./dados";

const CLASSE_STATUS: Record<StatusVinculoNcm, string> = {
  A_CLASSIFICAR: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  CLASSIFICADO: "bg-[oklch(0.58_0.15_160)]/10 text-[oklch(0.45_0.15_160)]",
  SEM_COBRANCA: "bg-muted text-muted-foreground",
};

/** Percentual do vínculo (MVA, alíquota interna) ou "—" quando não informado. */
const pct = (v: unknown) =>
  Number(v) > 0
    ? `${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
    : "—";

/** MVA na tabela: um valor, a faixa 4–12% ou a indicação de que a montadora tem MVA própria. */
function mvaDaLinha(p: Record<string, unknown> | null | undefined) {
  const m = lerMvaPorOrigem(p);
  if (!m) return "—";
  const valores = Object.values(m.demais).filter((n): n is number => n != null);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const faixa = min === max ? pct(min) : `${pct(max).replace("%", "")}–${pct(min)}`;
  return (
    <span title={resumoMvaPorOrigem(p)}>
      {faixa}
      {m.montadora && <span className="block text-[10px] text-muted-foreground">+ montadora</span>}
    </span>
  );
}

export function NcmCalculoTab({ empresaId }: { empresaId: string }) {
  const { isAdminOrFiscal } = useUserRole();
  const { data: vinculos = [], isLoading, error } = useVinculos(empresaId);
  const { data: logicas = [] } = useLogicas();
  const { data: itens = [] } = useItensDaEmpresa(empresaId);
  const hoje = hojeISO();
  const grupos = useMemo(() => agruparPorNcm(vinculos, hoje), [vinculos, hoje]);
  const qc = useQueryClient();
  const [classificandoAuto, setClassificandoAuto] = useState(false);

  async function classificarAuto() {
    setClassificandoAuto(true);
    try {
      const n = await classificarNcmsAutomatico(empresaId);
      await qc.invalidateQueries({ queryKey: chaveVinculos(empresaId) });
      if (n > 0) toast.success(`${n} NCM(s) classificado(s) automaticamente`, { description: "Revise os marcados como “automático”." });
      else
        toast.info("Nenhum NCM pendente pôde ser classificado", {
          description: "Nenhuma empresa do mesmo regime tem cálculo para esses NCMs, ou a empresa ainda não tem perfil fiscal.",
        });
    } finally {
      setClassificandoAuto(false);
    }
  }
  const ncms = useMemo(() => grupos.map((g) => g.ncm), [grupos]);
  const { data: outras = [] } = useVinculosOutrasEmpresas(empresaId, ncms);
  const sugestoes = useMemo(() => sugestoesPorNcm(outras, logicas), [outras, logicas]);
  const totais = useMemo(() => totaisPorNcm(itens, ncms), [itens, ncms]);

  const nomesDasNotas = useMemo(
    () => descricaoPorNcm(itens.map((i) => ({ ncm: i.ncm, descricao: i.descricao ?? null }))),
    [itens],
  );
  /** Nome do vínculo atual, de outra vigência do NCM ou das notas das auditorias da empresa. */
  const nomeDoNcm = (g: NcmDaEmpresa): string =>
    g.atual.descricao_produto ||
    g.historico.find((v) => v.descricao_produto)?.descricao_produto ||
    nomesDasNotas.get(g.ncm) ||
    "";
  const [busca, setBusca] = useState("");
  const [status, setStatus] = useState<"TODOS" | StatusVinculoNcm>("TODOS");
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [editando, setEditando] = useState<{ ncm: string; descricao: string | null } | null>(null);
  const [loteAberto, setLoteAberto] = useState(false);
  const [novoAberto, setNovoAberto] = useState(false);
  const [novoNcm, setNovoNcm] = useState("");

  const nomeLogica = (id: string | null) => logicas.find((l) => l.id === id)?.nome ?? "";
  const termo = busca.trim().toLowerCase();
  const digitos = termo.replace(/\D/g, "");
  const visiveis = grupos.filter(
    (g) =>
      (status === "TODOS" || g.atual.status === status) &&
      (!termo ||
        (digitos !== "" && g.ncm.includes(digitos)) ||
        nomeDoNcm(g).toLowerCase().includes(termo)),
  );
  const aClassificar = grupos.filter((g) => g.atual.status === "A_CLASSIFICAR").length;
  const escolhidos: NcmDaEmpresa[] = grupos.filter((g) => selecionados.has(g.ncm));
  const todosMarcados = visiveis.length > 0 && visiveis.every((g) => selecionados.has(g.ncm));
  const novoValido = /^(\d{4}|\d{6}|\d{8})$/.test(novoNcm.replace(/\D/g, ""));

  function alternar(ncm: string) {
    setSelecionados((s) => {
      const n = new Set(s);
      if (n.has(ncm)) n.delete(ncm);
      else n.add(ncm);
      return n;
    });
  }

  if (error) {
    const semTabela = /PGRST205|schema cache|does not exist/i.test(String(error.message));
    return (
      <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm">
        <p className="font-medium text-destructive">
          Não foi possível carregar os NCMs da empresa.
        </p>
        <p className="mt-1 text-muted-foreground">
          {semTabela
            ? "A tabela de NCMs por empresa ainda não existe no banco. Falta rodar no Supabase a atualização 20261223b_fronteira_ncm_por_empresa.sql."
            : error.message}
        </p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">NCMs e cálculos</h3>
          <p className="text-sm text-muted-foreground">
            Cada item das notas desta empresa é calculado pela lógica do seu NCM. NCM sem
            classificação deixa a nota pendente.
            {aClassificar > 0 && ` ${aClassificar} NCM(s) aguardam classificação.`}
          </p>
        </div>
        {isAdminOrFiscal && (
          <div className="flex flex-wrap gap-2">
            {selecionados.size > 0 && (
              <Button size="sm" onClick={() => setLoteAberto(true)}>
                <ListChecks className="mr-1.5 h-4 w-4" />
                Classificar {selecionados.size} selecionado(s)
              </Button>
            )}
            {vinculos.some((v) => v.status === "A_CLASSIFICAR") && (
              <Button size="sm" variant="outline" disabled={classificandoAuto} onClick={() => void classificarAuto()}>
                {classificandoAuto ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Wand2 className="mr-1.5 h-4 w-4" />}
                Classificar pendentes automaticamente
              </Button>
            )}
            <CopiarDeEmpresaDialog empresaId={empresaId} destino={vinculos} logicas={logicas} />
            <Button size="sm" variant="outline" onClick={() => setNovoAberto(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Adicionar NCM
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por NCM ou descrição"
            className="pl-8"
            aria-label="Buscar NCM"
          />
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
          <SelectTrigger className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="TODOS">Todos os status</SelectItem>
            {(Object.keys(STATUS_VINCULO) as StatusVinculoNcm[]).map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_VINCULO[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {grupos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          Nenhum NCM cadastrado. Os NCMs aparecem aqui automaticamente quando uma auditoria da
          empresa é processada, ou podem ser copiados de outra empresa.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                {isAdminOrFiscal && (
                  <TableHead className="w-10">
                    <Checkbox
                      checked={todosMarcados}
                      onCheckedChange={(v) =>
                        setSelecionados(v ? new Set(visiveis.map((g) => g.ncm)) : new Set())
                      }
                      aria-label="Selecionar todos"
                    />
                  </TableHead>
                )}
                <TableHead>NCM</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Lógica</TableHead>
                <TableHead className="text-right">MVA</TableHead>
                <TableHead className="text-right">Alíq. interna</TableHead>
                <TableHead>Parâmetros</TableHead>
                <TableHead>Vigência</TableHead>
                <TableHead className="text-right">Notas</TableHead>
                <TableHead className="text-right">Valor dos produtos</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiveis.map((g) => {
                const v = g.atual;
                const t = totais.get(g.ncm);
                const sugestao = v.status === "A_CLASSIFICAR" ? sugestoes.get(g.ncm) : undefined;
                return (
                  <TableRow
                    key={g.ncm}
                    className="cursor-pointer"
                    onClick={() => setEditando({ ncm: g.ncm, descricao: nomeDoNcm(g) || null })}
                  >
                    {isAdminOrFiscal && (
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selecionados.has(g.ncm)}
                          onCheckedChange={() => alternar(g.ncm)}
                          aria-label={`Selecionar NCM ${g.ncm}`}
                        />
                      </TableCell>
                    )}
                    <TableCell className="font-mono text-xs">{g.ncm}</TableCell>
                    <TableCell className="max-w-64 truncate text-xs" title={nomeDoNcm(g)}>
                      {nomeDoNcm(g) || "—"}
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium",
                          CLASSE_STATUS[v.status as StatusVinculoNcm],
                        )}
                      >
                        {STATUS_VINCULO[v.status as StatusVinculoNcm] ?? v.status}
                      </span>
                      {v.status !== "A_CLASSIFICAR" && v.origem === "AUTOMATICO" && (
                        <span
                          className="ml-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300"
                          title="Classificado automaticamente pelo cálculo das empresas do mesmo regime: revise"
                        >
                          automático
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {nomeLogica(v.logica_calculo_id) || (sugestao ? "" : "—")}
                      {sugestao && (
                        <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
                          <Lightbulb className="h-3 w-3" />
                          Usado em {sugestao.empresas}{" "}
                          {sugestao.empresas === 1 ? "empresa" : "empresas"} como{" "}
                          {sugestao.logicaNome}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {mvaDaLinha(v.parametros)}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {pct(v.parametros?.["aliquota_interna"])}
                    </TableCell>
                    <TableCell
                      className="max-w-56 truncate text-xs text-muted-foreground"
                      title={resumoParametros(v)}
                    >
                      {resumoParametros(v) || "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs tabular-nums">
                      {fmtData(v.vigencia_inicio)} –{" "}
                      {v.vigencia_fim ? fmtData(v.vigencia_fim) : "em vigor"}
                      {g.historico.length > 1 && (
                        <Badge variant="outline" className="ml-1.5 text-[10px]">
                          {g.historico.length} vigências
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {t?.notas ?? 0}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {formatBRL(t?.valorProdutos ?? 0)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {editando && (
        <ClassificarNcmDialog
          empresaId={empresaId}
          ncm={editando.ncm}
          descricao={editando.descricao}
          sugestao={sugestoes.get(editando.ncm)}
          open
          onOpenChange={(o) => !o && setEditando(null)}
        />
      )}

      <ClassificarEmLoteDialog
        empresaId={empresaId}
        selecionados={escolhidos}
        logicas={logicas}
        open={loteAberto}
        onOpenChange={setLoteAberto}
        onConcluido={() => setSelecionados(new Set())}
      />

      <Dialog open={novoAberto} onOpenChange={setNovoAberto}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Adicionar NCM</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="novo-ncm">NCM ou prefixo (4, 6 ou 8 dígitos)</Label>
            <Input
              id="novo-ncm"
              inputMode="numeric"
              value={novoNcm}
              onChange={(e) => setNovoNcm(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Um prefixo vale para todos os NCMs que começam com ele; o NCM mais específico sempre
              vence.
            </p>
          </div>
          <DialogFooter>
            <Button
              disabled={!novoValido}
              onClick={() => {
                setNovoAberto(false);
                setEditando({ ncm: novoNcm.replace(/\D/g, ""), descricao: null });
                setNovoNcm("");
              }}
            >
              Continuar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

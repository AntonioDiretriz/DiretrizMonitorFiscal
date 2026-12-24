import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
import {
  planejarCopia,
  resumoParametros,
  STATUS_VINCULO,
  type VinculoLinha,
} from "@/lib/fronteira/empresa-ncm-calculo";
import type { LogicaDoItem, StatusVinculoNcm } from "@/lib/fronteira/resolver-calculo-item";
import { chaveVinculos, hojeISO, salvarClassificacao, useEmpresas, useVinculos } from "./dados";

const ROTULO_ACAO = {
  CRIAR: "Será criado",
  CLASSIFICAR_PENDENTE: "Classifica o pendente",
  IGNORAR: "Ignorado",
} as const;

interface Props {
  empresaId: string;
  destino: VinculoLinha[];
  logicas: LogicaDoItem[];
}

/** Copia os vínculos em vigor de outra empresa, sem sobrescrever os desta (origem COPIA). */
export function CopiarDeEmpresaDialog({ empresaId, destino, logicas }: Props) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [origemId, setOrigemId] = useState<string | null>(null);
  const [copiando, setCopiando] = useState(false);
  const { data: empresas = [] } = useEmpresas();
  const { data: origem = [], isFetching } = useVinculos(origemId);
  const hoje = hojeISO();
  const plano = useMemo(
    () => (origemId ? planejarCopia(origem, destino, hoje) : []),
    [origemId, origem, destino, hoje],
  );
  const aplicaveis = plano.filter((p) => p.acao !== "IGNORAR");
  const nomeLogica = (id: string | null) => logicas.find((l) => l.id === id)?.nome ?? "";

  async function copiar() {
    setCopiando(true);
    const falhas: string[] = [];
    for (const p of aplicaveis) {
      const o = p.origem;
      const pendente =
        p.acao === "CLASSIFICAR_PENDENTE"
          ? (destino.find((d) => d.id === p.destinoId) ?? null)
          : null;
      const { sugestao_logica_id: _s, ...parametros } = o.parametros ?? {};
      try {
        await salvarClassificacao(
          empresaId,
          o.ncm,
          o.descricao_produto ?? null,
          pendente,
          {
            status: o.status === "SEM_COBRANCA" ? "SEM_COBRANCA" : "CLASSIFICADO",
            logicaId: o.logica_calculo_id,
            parametros,
            fundamento: o.fundamento,
            aPartirDe: o.vigencia_inicio,
          },
          "COPIA",
        );
      } catch (e) {
        falhas.push(`${o.ncm}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    await qc.invalidateQueries({ queryKey: chaveVinculos(empresaId) });
    setCopiando(false);
    const ok = aplicaveis.length - falhas.length;
    if (ok > 0) toast.success(`${ok} vínculo(s) copiados`);
    if (falhas.length > 0)
      toast.error(`${falhas.length} vínculo(s) não foram copiados`, {
        description: falhas.join("\n"),
      });
    setOpen(false);
    setOrigemId(null);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Copy className="mr-1.5 h-4 w-4" />
          Copiar de outra empresa
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Copiar vínculos de outra empresa</DialogTitle>
          <DialogDescription>
            Copia os NCMs em vigor (classificados ou sem cobrança). Nenhum vínculo desta empresa é
            sobrescrito.
          </DialogDescription>
        </DialogHeader>
        <div className="max-w-md space-y-1.5">
          <Label>Empresa de origem</Label>
          <Select value={origemId ?? ""} onValueChange={setOrigemId}>
            <SelectTrigger>
              <SelectValue placeholder="Selecione a empresa..." />
            </SelectTrigger>
            <SelectContent>
              {empresas
                .filter((e) => e.id !== empresaId)
                .map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.razao_social}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>

        {origemId &&
          (isFetching ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando vínculos…
            </p>
          ) : plano.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              A empresa de origem não tem vínculos em vigor.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>NCM</TableHead>
                    <TableHead>Vínculo na origem</TableHead>
                    <TableHead>Nesta empresa</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {plano.map((p) => (
                    <TableRow
                      key={p.origem.id}
                      className={p.acao === "IGNORAR" ? "text-muted-foreground" : undefined}
                    >
                      <TableCell className="font-mono text-xs">{p.origem.ncm}</TableCell>
                      <TableCell className="text-xs">
                        {p.origem.status === "SEM_COBRANCA"
                          ? STATUS_VINCULO[p.origem.status as StatusVinculoNcm]
                          : nomeLogica(p.origem.logica_calculo_id)}
                        <span className="block text-muted-foreground">
                          {resumoParametros(p.origem)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={p.acao === "IGNORAR" ? "outline" : "secondary"}>
                          {ROTULO_ACAO[p.acao]}
                        </Badge>
                        {p.motivo && <span className="block text-xs">{p.motivo}</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ))}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button onClick={copiar} disabled={copiando || aplicaveis.length === 0}>
            {copiando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Copiar {aplicaveis.length} vínculo(s)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

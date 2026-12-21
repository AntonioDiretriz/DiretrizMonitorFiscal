import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  corDaDiferenca,
  FILTRO_INICIAL,
  type CampoOrdem,
  type CorDiferenca,
  type FiltroNotas,
  type NotaFiltravel,
} from "@/lib/fronteira/filtro-notas";
import { cn } from "@/lib/utils";

const CORES: Array<{ valor: CorDiferenca; rotulo: string; classe: string }> = [
  { valor: "VERMELHO", rotulo: "Vermelho: SEFAZ cobrou a mais", classe: "bg-destructive" },
  { valor: "VERDE", rotulo: "Verde: SEFAZ cobrou a menos", classe: "bg-emerald-600" },
  { valor: "CINZA", rotulo: "Cinza: sem diferença", classe: "bg-muted-foreground" },
];

const CAMPOS: Record<CampoOrdem, string> = {
  EXTRATO: "Ordem do extrato",
  NNF: "Número da nota",
  VALOR_NF: "Valor da NF",
  ICMS_SEFAZ: "ICMS SEFAZ",
  ICMS_CALCULADO: "ICMS calculado",
  DIFERENCA: "Diferença",
  COR: "Cor",
};

export function FiltroNotasBar({
  notas,
  filtro,
  onChange,
}: {
  /** Todas as notas, para a contagem por cor. */
  notas: NotaFiltravel[];
  filtro: FiltroNotas;
  onChange: (f: FiltroNotas) => void;
}) {
  const mudar = (p: Partial<FiltroNotas>) => onChange({ ...filtro, ...p });
  const contagem = (cor: CorDiferenca) =>
    notas.filter((n) => corDaDiferenca(n.diferenca) === cor).length;
  const alterado = (Object.keys(FILTRO_INICIAL) as Array<keyof FiltroNotas>).some(
    (k) => filtro[k] !== FILTRO_INICIAL[k],
  );

  return (
    <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
      <div className="relative w-full sm:w-64">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={filtro.busca}
          onChange={(e) => mudar({ busca: e.target.value })}
          placeholder="Nota, CNPJ ou emitente"
          aria-label="Buscar nota"
          className="pl-8"
        />
      </div>
      <Select value={filtro.cor} onValueChange={(v) => mudar({ cor: v as FiltroNotas["cor"] })}>
        <SelectTrigger className="w-full sm:w-72" aria-label="Filtrar por cor">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="TODAS">Todas as cores</SelectItem>
          {CORES.map((c) => (
            <SelectItem key={c.valor} value={c.valor}>
              <span className="flex items-center gap-2">
                <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", c.classe)} />
                {c.rotulo} ({contagem(c.valor)})
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={filtro.campo} onValueChange={(v) => mudar({ campo: v as CampoOrdem })}>
        <SelectTrigger className="w-full sm:w-48" aria-label="Ordenar por">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(CAMPOS) as CampoOrdem[]).map((c) => (
            <SelectItem key={c} value={c}>
              {CAMPOS[c]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" onClick={() => mudar({ decrescente: !filtro.decrescente })}>
        {filtro.decrescente ? (
          <ArrowDown className="mr-1.5 h-4 w-4" />
        ) : (
          <ArrowUp className="mr-1.5 h-4 w-4" />
        )}
        {filtro.decrescente ? "Decrescente" : "Crescente"}
      </Button>
      {alterado && (
        <Button variant="ghost" onClick={() => onChange(FILTRO_INICIAL)}>
          Limpar
        </Button>
      )}
    </div>
  );
}

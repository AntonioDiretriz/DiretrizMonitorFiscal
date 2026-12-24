import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { parseInputNumber } from "@/lib/fronteira/logicas-calculo";
import { ajustarGrupo, type GrupoMvaForm, type MvaForm } from "@/lib/fronteira/mva-origem-form";

interface Props {
  valor: MvaForm;
  onChange: (v: MvaForm) => void;
  /** Alíquota interna digitada no NCM; em branco usa 20,5% para preencher as ajustadas. */
  aliqInterna: string;
  idPrefixo: string;
}

const COLUNAS = ["4", "7", "12"] as const;

/** MVA do NCM por origem da mercadoria (demais fornecedores / montadora) e alíquota interestadual. */
export function MvaPorOrigemCampos({ valor, onChange, aliqInterna, idPrefixo }: Props) {
  const interna = parseInputNumber(aliqInterna) > 0 ? parseInputNumber(aliqInterna) : 20.5;

  function linha(chave: "demais" | "montadora", titulo: string) {
    const g = valor[chave];
    const mudar = (novo: GrupoMvaForm) => onChange({ ...valor, [chave]: novo });
    return (
      <div className="grid grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))] items-center gap-2">
        <span className="text-xs font-medium">{titulo}</span>
        <Input
          id={`${idPrefixo}-${chave}-original`}
          aria-label={`MVA original (${titulo})`}
          inputMode="decimal"
          value={g.original}
          placeholder="Original"
          onChange={(e) => mudar(ajustarGrupo({ ...g, original: e.target.value }, interna))}
        />
        {COLUNAS.map((a) => (
          <Input
            key={a}
            aria-label={`MVA ${a}% (${titulo})`}
            inputMode="decimal"
            value={g[a]}
            onChange={(e) => mudar({ ...g, [a]: e.target.value })}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="grid grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))] gap-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <span>MVA (%)</span>
        <span>Original</span>
        <span>Inter. 4%</span>
        <span>Inter. 7%</span>
        <span>Inter. 12%</span>
      </div>
      {linha(
        "demais",
        valor.diferenciarMontadora ? "Demais fornecedores" : "Todos os fornecedores",
      )}
      {valor.diferenciarMontadora && linha("montadora", "Vinda da montadora")}
      <label className="flex items-center justify-between gap-3 pt-1 text-sm">
        <span>
          MVA diferente quando a mercadoria vem da montadora
          <span className="block text-xs text-muted-foreground">
            Ex.: autopeças (Prot. ICMS 41/2008): 36,56% da montadora e 71,78% dos demais. As
            montadoras são cadastradas no perfil fiscal da empresa.
          </span>
        </span>
        <Switch
          checked={valor.diferenciarMontadora}
          onCheckedChange={(v) => onChange({ ...valor, diferenciarMontadora: v })}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Digite a MVA original para preencher 4%, 7% e 12% com a fórmula da MVA ajustada (alíquota
        interna de {String(interna).replace(".", ",")}%); dá para corrigir cada valor. Em branco,
        vale a tabela de MVAs.
      </p>
    </div>
  );
}

import { useState } from "react";
import { BellRing, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { DIAS_PADRAO, MAX_DIAS, normalizarDias, textoDias, useAvisos, type TipoAviso } from "@/lib/avisos";

const SUGESTOES = [90, 60, 45, 30, 15, 7, 3, 1];
const MAX_AVISOS = 8;
const NOMES: Record<TipoAviso, string> = { certificado: "Certificados digitais", certidao: "Certidões", caixa_postal: "Caixas postais" };

/** Mostra quando os avisos saem e deixa escolher os dias (um e-mail em cada dia escolhido). */
export function FrequenciaAvisos({ tipo }: { tipo: TipoAviso }) {
  const { podeEditar } = useAuth();
  const { dias, salvar, carregando, erro } = useAvisos(tipo);
  const [aberto, setAberto] = useState(false);
  const [sel, setSel] = useState<number[]>([]);
  const [outro, setOutro] = useState("");
  const [salvando, setSalvando] = useState(false);

  const abrir = (o: boolean) => { if (o) { setSel(dias); setOutro(""); } setAberto(o); };
  const alternar = (d: number) => {
    if (!sel.includes(d) && sel.length >= MAX_AVISOS) { toast.error(`No máximo ${MAX_AVISOS} avisos.`); return; }
    setSel(sel.includes(d) ? sel.filter((x) => x !== d) : normalizarDias([...sel, d]));
  };
  const incluirOutro = () => {
    const d = Number(outro);
    if (!Number.isInteger(d) || d < 1 || d > MAX_DIAS) { toast.error(`Informe um número de 1 a ${MAX_DIAS}.`); return; }
    if (!sel.includes(d)) alternar(d);
    setOutro("");
  };
  const gravar = async () => {
    setSalvando(true);
    try {
      await salvar(sel);
      toast.success(`${NOMES[tipo]}: avisos ${textoDias(sel)} antes`);
      setAberto(false);
    } catch (e) {
      toast.error("Não foi possível salvar", { description: (e as Error).message });
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Avisos por e-mail <b className="text-foreground">{textoDias(dias)}</b> antes do vencimento</span>
      {podeEditar && !erro && (
        <Dialog open={aberto} onOpenChange={abrir}>
          <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={carregando}><BellRing className="mr-1.5 h-3.5 w-3.5" />Alterar</Button>
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{NOMES[tipo]}: quando avisar</DialogTitle>
              <DialogDescription>Marque quantos dias antes do vencimento o e-mail deve sair. É um e-mail para cada dia marcado.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap gap-2">
              {normalizarDias([...SUGESTOES, ...sel]).map((d) => (
                <Button key={d} type="button" size="sm" variant={sel.includes(d) ? "default" : "outline"} aria-pressed={sel.includes(d)} onClick={() => alternar(d)}>
                  {d} {d === 1 ? "dia" : "dias"}
                </Button>
              ))}
            </div>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); incluirOutro(); }}>
              <Input type="number" min={1} max={MAX_DIAS} placeholder="Outro nº de dias" value={outro} onChange={(e) => setOutro(e.target.value)} />
              <Button type="submit" variant="outline" disabled={!outro}><Plus className="mr-1 h-4 w-4" />Incluir</Button>
            </form>
            <div className="flex flex-wrap justify-between gap-2">
              <Button type="button" variant="ghost" onClick={() => setSel(DIAS_PADRAO)}>Voltar ao padrão</Button>
              <Button type="button" onClick={gravar} disabled={!sel.length || salvando}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

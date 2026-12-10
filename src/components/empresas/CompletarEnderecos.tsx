import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { db } from "@/lib/dp/db";
import { buscarCnpj, camposFaltantes, type EnderecoCnpj } from "@/lib/empresas/cnpj";
import { paginar } from "@/lib/fiscal/dados";

type Empresa = { id: string; razao_social: string; cnpj: string | null } & Partial<Record<keyof EnderecoCnpj, string | null>>;
type Falha = { nome: string; motivo: string };
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const digitos = (v: string | null) => (v ?? "").replace(/\D/g, "");

/** Consulta o CNPJ das empresas ativas sem endereço e grava só os campos vazios. */
export function CompletarEnderecos({ aberto, onOpenChange, onConcluido }: { aberto: boolean; onOpenChange: (o: boolean) => void; onConcluido: () => void }) {
  const [lista, setLista] = useState<Empresa[] | null>(null);
  const [erro, setErro] = useState("");
  const [rodando, setRodando] = useState(false);
  const [feitas, setFeitas] = useState(0);
  const [salvas, setSalvas] = useState(0);
  const [falhas, setFalhas] = useState<Falha[]>([]);
  const [terminou, setTerminou] = useState(false);
  const parar = useRef(false);

  useEffect(() => {
    if (!aberto) return;
    let vale = true;
    parar.current = false;
    setLista(null); setErro(""); setFeitas(0); setSalvas(0); setFalhas([]); setTerminou(false);
    paginar<Empresa>((de) => db.from("empresas").select("id, razao_social, cnpj, cep, logradouro, numero, complemento, bairro, municipio, uf")
      .eq("ativa", true).order("razao_social").order("id").range(de, de + 999))
      .then((l) => { if (vale) setLista(l.filter((e) => !e.cep?.trim() && !e.logradouro?.trim())); })
      .catch((e) => { if (vale) setErro(e?.message ?? "Não foi possível carregar as empresas."); });
    return () => { vale = false; parar.current = true; };
  }, [aberto]);

  async function preencher() {
    if (!lista) return;
    setRodando(true);
    for (const [i, e] of lista.entries()) {
      if (parar.current) break;
      try {
        const cnpj = digitos(e.cnpj);
        if (cnpj.length !== 14) throw new Error("Sem CNPJ válido");
        let dados;
        try { dados = await buscarCnpj(cnpj); } catch (x) {
          if (!(x as Error).message.includes("ocupado")) throw x;
          await espera(5000); // limite de consultas: espera e tenta mais uma vez
          dados = await buscarCnpj(cnpj);
        }
        const novos = camposFaltantes(e, dados.endereco);
        if (!novos.cep && !novos.logradouro) throw new Error("A consulta não trouxe o endereço");
        const { data, error } = await db.from("empresas").update(novos).eq("id", e.id).select("id");
        if (error) throw new Error(error.message);
        if (!data?.length) throw new Error("Sem permissão para editar");
        setSalvas((n) => n + 1);
      } catch (x) {
        setFalhas((f) => [...f, { nome: e.razao_social, motivo: (x as Error).message }]);
      }
      setFeitas(i + 1);
      await espera(400);
    }
    setRodando(false); setTerminou(true);
    onConcluido();
  }

  const total = lista?.length ?? 0;
  return (
    <Dialog open={aberto} onOpenChange={(o) => { if (!rodando) onOpenChange(o); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Completar endereços pelo CNPJ</DialogTitle>
          <DialogDescription>Busca o endereço das empresas ativas que estão sem CEP e sem logradouro, e já salva. O que está preenchido não muda.</DialogDescription>
        </DialogHeader>
        {erro ? <p className="text-sm text-destructive">{erro}</p>
          : !lista ? <div className="flex justify-center py-6"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
          : total === 0 ? <p className="text-sm">Todas as empresas ativas já têm endereço.</p>
          : (
            <div className="space-y-3 text-sm" aria-live="polite">
              {!rodando && !terminou && <p><b>{total}</b> empresa(s) sem endereço. Deve levar cerca de {Math.max(1, Math.ceil(total * 1.5 / 60))} min; mantenha esta janela aberta.</p>}
              {(rodando || terminou) && <><Progress value={(feitas / total) * 100} aria-label="Andamento" /><p>{feitas} de {total} consultadas · {salvas} preenchida(s){falhas.length ? ` · ${falhas.length} com falha` : ""}</p></>}
              {falhas.length > 0 && (
                <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
                  {falhas.map((f, i) => <li key={i} className="flex justify-between gap-3 px-3 py-1.5"><span className="truncate">{f.nome}</span><span className="shrink-0 text-muted-foreground">{f.motivo}</span></li>)}
                </ul>
              )}
              {terminou && falhas.length > 0 && <p className="text-muted-foreground">As que falharam continuam sem endereço. Abra esta janela de novo para tentar só elas.</p>}
            </div>
          )}
        <DialogFooter>
          {rodando ? <Button variant="outline" onClick={() => { parar.current = true; }}>Parar</Button>
            : !terminou && total > 0 ? <Button onClick={preencher}>Preencher {total} empresa(s)</Button>
            : <Button variant="outline" onClick={() => onOpenChange(false)}>Fechar</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

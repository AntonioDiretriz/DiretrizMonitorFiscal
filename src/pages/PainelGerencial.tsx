import { useState } from "react";
import { PainelFaturamento } from "@/components/painel/PainelFaturamento";
import { PainelFinanceiro } from "@/components/painel/PainelFinanceiro";
import { PainelNcm } from "@/components/painel/PainelNcm";
import { Vazio } from "@/components/painel/comum";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";

/** Cada aba só aparece para quem já tem acesso ao módulo de onde vêm os dados. */
export default function PainelGerencial() {
  const { temModulo } = useAuth();
  const atual = new Date().getFullYear();
  const [ano, setAno] = useState(atual);
  const abas = [
    { id: "faturamento", nome: "Faturamento", ver: temModulo("fiscal:apuracao-lp"), tela: <PainelFaturamento ano={ano} /> },
    { id: "financeiro", nome: "Financeiro", ver: temModulo("financeiro:contas-receber") || temModulo("financeiro:contas-pagar"), tela: <PainelFinanceiro ano={ano} /> },
    { id: "ncm", nome: "NCMs", ver: temModulo("fiscal:confronto-xml"), tela: <PainelNcm ano={ano} /> },
  ].filter((a) => a.ver);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Painel Gerencial</h1>
          <p className="text-sm text-muted-foreground">Faturamento dos clientes, financeiro do escritório e custo das compras por NCM</p>
        </div>
        <Select value={String(ano)} onValueChange={(v) => setAno(Number(v))}>
          <SelectTrigger className="w-28" aria-label="Ano"><SelectValue /></SelectTrigger>
          <SelectContent>{Array.from({ length: 6 }, (_, i) => atual + 1 - i).map((a) => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {!abas.length ? <Vazio>Seu usuário não tem acesso ao Fiscal nem ao Financeiro. Peça a liberação em Equipe.</Vazio> : (
        <Tabs defaultValue={abas[0].id}>
          <TabsList>{abas.map((a) => <TabsTrigger key={a.id} value={a.id}>{a.nome}</TabsTrigger>)}</TabsList>
          {abas.map((a) => <TabsContent key={a.id} value={a.id} className="mt-4">{a.tela}</TabsContent>)}
        </Tabs>
      )}
    </div>
  );
}

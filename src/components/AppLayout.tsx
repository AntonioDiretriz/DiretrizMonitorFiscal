import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { Outlet, useLocation } from "react-router-dom";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";

/** Alterna entre tema claro e escuro (a escolha fica salva no navegador). */
function BotaoTema() {
  const { resolvedTheme, setTheme } = useTheme();
  const escuro = resolvedTheme === "dark";
  const rotulo = escuro ? "Usar tema claro" : "Usar tema escuro";
  return (
    <Button variant="ghost" size="icon" className="ml-auto" title={rotulo} aria-label={rotulo} onClick={() => setTheme(escuro ? "light" : "dark")}>
      {escuro ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
    </Button>
  );
}

/** Título do cabeçalho por rota. O prefixo mais longo que casar com a URL vence. */
const TITULOS: [string, string][] = [
  ["/rotinas/painel", "Rotinas · Painel de Tarefas"],
  ["/rotinas/checklists", "Rotinas · Checklists"],
  ["/rotinas/calendario", "Rotinas · Calendário"],
  ["/rotinas/dashboard", "Rotinas · Dashboard"],
  ["/rotinas/automacao", "Rotinas · Automação"],
  ["/rotinas", "Rotinas · Tarefas"],
  ["/empresas", "Empresas"],
  ["/certificados", "Certificados Digitais"],
  ["/prazos", "Prazos Acordados"],
  ["/alertas", "Alertas"],
  ["/configuracoes", "Configurações"],
  ["/usuarios", "Equipe"],
  ["/caixas-postais", "Caixas Postais"],
  ["/financeiro", "Financeiro"],
  ["/finance-insight", "Finance Insight"],
  ["/contas-pagar", "Contas a Pagar"],
  ["/plano-contas", "Plano de Contas"],
  ["/regras-conciliacao", "Regras de Conciliação"],
  ["/conciliacao-iss", "Conciliação ISS"],
  ["/conciliacao", "Conciliação Bancária"],
  ["/fornecedores", "Fornecedores"],
  ["/obrigacoes", "Obrigações"],
  ["/configuracao/obrigacoes", "Configuração de Obrigações"],
  ["/diagnostico-fiscal", "Diagnóstico Fiscal"],
  ["/relatorios", "Análise Gerencial"],
  ["/painel-gerencial", "Painel Gerencial"],
  ["/departamentos", "Departamentos"],
  ["/comissao-esocial", "Análise da Folha"],
  ["/confronto-xml", "Confronto XML"],
  ["/fiscal/fronteira", "Fronteira ICMS"],
  ["/fiscal/apuracao-lp", "Apuração Lucro Presumido"],
  ["/fiscal/apuracao-lr", "Apuração Lucro Real"],
  ["/dp/admissoes", "Dpto Pessoal · Admissões"],
  ["/dp/variaveis", "Dpto Pessoal · Variáveis da Folha"],
  ["/dp/vr", "Dpto Pessoal · VR"],
  ["/dp/competencia", "Dpto Pessoal · Competência"],
];

function tituloDaRota(pathname: string): string {
  if (pathname === "/") return "Monitoramento de Certidões Negativas";
  const achado = TITULOS
    .filter(([prefixo]) => pathname === prefixo || pathname.startsWith(prefixo + "/"))
    .sort((a, b) => b[0].length - a[0].length)[0];
  return achado?.[1] ?? "Diretriz";
}

export function AppLayout() {
  const { pathname } = useLocation();
  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full">
        <AppSidebar />
        <div className="flex-1 flex flex-col">
          <header className="h-14 flex items-center border-b bg-card px-4">
            <SidebarTrigger className="mr-4" />
            <h2 className="text-sm font-medium text-muted-foreground">
              {tituloDaRota(pathname)}
            </h2>
            <BotaoTema />
          </header>
          <main className="flex-1 p-6 overflow-auto">
            <Outlet />
          </main>
          <footer className="border-t bg-card px-6 py-2 text-center">
            <p className="text-xs text-muted-foreground">
              © {new Date().getFullYear()} <span className="font-semibold text-foreground">Diretriz Contabilidade</span> — Todos os direitos reservados
            </p>
          </footer>
        </div>
      </div>
    </SidebarProvider>
  );
}

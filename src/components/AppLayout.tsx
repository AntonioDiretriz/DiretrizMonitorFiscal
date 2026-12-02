import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { Outlet } from "react-router-dom";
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

export function AppLayout() {
  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full">
        <AppSidebar />
        <div className="flex-1 flex flex-col">
          <header className="h-14 flex items-center border-b bg-card px-4">
            <SidebarTrigger className="mr-4" />
            <h2 className="text-sm font-medium text-muted-foreground">
              Monitoramento de Certidões Negativas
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

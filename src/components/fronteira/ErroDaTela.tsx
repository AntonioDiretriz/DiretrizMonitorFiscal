import { Component, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Se uma tela do Fronteira der erro, mostra a mensagem no lugar dela em vez de deixar a
 * página em branco. Trocar de aba (key) limpa o erro.
 */
export class ErroDaTela extends Component<{ children: ReactNode }, { erro: Error | null }> {
  state = { erro: null as Error | null };

  static getDerivedStateFromError(erro: Error) {
    return { erro };
  }

  componentDidCatch(erro: Error) {
    console.error("Erro na tela do Fronteira", erro);
  }

  render() {
    if (!this.state.erro) return this.props.children;
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-sm">
        <div className="flex items-center gap-2 font-semibold text-destructive">
          <AlertTriangle className="h-4 w-4" /> Não foi possível abrir esta tela
        </div>
        <p className="mt-1 text-muted-foreground">{this.state.erro.message}</p>
        <Button size="sm" variant="outline" className="mt-4" onClick={() => this.setState({ erro: null })}>
          Tentar de novo
        </Button>
      </div>
    );
  }
}

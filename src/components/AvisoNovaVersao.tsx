import { useEffect } from "react";
import { toast } from "sonner";

const scriptPrincipal = (html: string) => html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null;

/** Avisa, com um botão para atualizar, quando a aba aberta está numa versão antiga do sistema. */
export function AvisoNovaVersao() {
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const atual = scriptPrincipal(document.documentElement.innerHTML);
    if (!atual) return;
    let ultima = Date.now();
    const verificar = async () => {
      if (document.visibilityState !== "visible" || Date.now() - ultima < 60_000) return;
      ultima = Date.now();
      try {
        const r = await fetch("/", { cache: "no-store" });
        const nova = r.ok ? scriptPrincipal(await r.text()) : null;
        if (nova && nova !== atual) {
          toast.info("Há uma versão nova do sistema", {
            id: "nova-versao", duration: Infinity, description: "Salve o que estiver fazendo e atualize.",
            action: { label: "Atualizar", onClick: () => window.location.reload() },
          });
        }
      } catch { /* sem internet: tenta na próxima */ }
    };
    const t = setInterval(verificar, 5 * 60_000);
    document.addEventListener("visibilitychange", verificar);
    window.addEventListener("focus", verificar);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", verificar); window.removeEventListener("focus", verificar); };
  }, []);
  return null;
}

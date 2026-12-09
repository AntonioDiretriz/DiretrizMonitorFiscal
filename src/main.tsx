import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

// Depois de uma nova publicação, uma aba aberta pode pedir arquivos que não existem
// mais (PDF, telas carregadas sob demanda). Recarrega uma vez para pegar a versão nova.
window.addEventListener("vite:preloadError", (e) => {
  try {
    if (sessionStorage.getItem("recarregou-versao")) return;
    sessionStorage.setItem("recarregou-versao", "1");
  } catch { /* sem sessionStorage: recarrega mesmo assim */ }
  e.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => {
  setTimeout(() => { try { sessionStorage.removeItem("recarregou-versao"); } catch { /* ignore */ } }, 10_000);
});

createRoot(document.getElementById("root")!).render(<App />);

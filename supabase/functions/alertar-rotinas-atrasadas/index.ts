// Rotinas → alerta de atraso
// Roda 1x por dia (pg_cron). Junta as rotinas abertas cujo prazo já passou e
// que ainda não foram avisadas; manda a cada colaborador a sua lista e um
// resumo consolidado para a supervisão. Cada atraso é avisado uma vez
// (volta a avisar se o prazo ou a responsável mudar, ou se a rotina for reaberta).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const SUPERVISAO = (Deno.env.get("ROTINAS_ALERTA_EMAIL") ?? Deno.env.get("PRAZOS_ALERTA_EMAIL") ?? "antonio@diretriz.cnt.br")
  .split(",").map((s) => s.trim()).filter(Boolean);
const APP_URL = Deno.env.get("APP_URL") || "https://diretriz-monitor-fiscal.vercel.app";
const LOGO_URL = "https://awdfeqxagqplpotjwant.supabase.co/storage/v1/object/public/obrigacoes-docs/logomarca2.jpg";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const FECHADAS = ["concluida", "cancelada", "nao_aplicavel"];

type Linha = {
  id: string; titulo: string; competencia: string | null; status: string;
  data_vencimento: string; data_vencimento_interno: string | null; prazo_interno: string | null;
  empresas: { razao_social: string } | null;
  responsavel: { nome: string; email: string | null } | null;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fmtData = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
const resposta = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const prazo = (r: Linha) => (r.prazo_interno ?? r.data_vencimento_interno ?? r.data_vencimento).slice(0, 10);

function tabela(itens: Linha[], hoje: string, comResponsavel: boolean) {
  const dias = (p: string) => Math.round((Date.parse(hoje) - Date.parse(p)) / 86_400_000);
  const td = 'style="padding:8px;border-bottom:1px solid #e5e7eb"';
  return `<table style="width:100%;border-collapse:collapse;font-size:14px;color:#111827">
    <thead><tr style="background:#f3f4f6;text-align:left">
      <th style="padding:8px">Empresa</th><th style="padding:8px">Rotina</th>${comResponsavel ? '<th style="padding:8px">Colaborador</th>' : ""}
      <th style="padding:8px">Prazo</th><th style="padding:8px">Atraso</th>
    </tr></thead><tbody>${itens.map((r) => `<tr>
      <td ${td}>${esc(r.empresas?.razao_social ?? "—")}</td>
      <td ${td}>${esc(r.titulo)}${r.competencia ? ` <span style="color:#6b7280">(${esc(r.competencia)})</span>` : ""}</td>
      ${comResponsavel ? `<td ${td}>${esc(r.responsavel?.nome ?? "Sem responsável")}</td>` : ""}
      <td ${td} style="white-space:nowrap">${fmtData(prazo(r))}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e7eb;color:#ed3237;font-weight:bold;white-space:nowrap">${dias(prazo(r))} dia(s)</td>
    </tr>`).join("")}</tbody></table>`;
}

const moldura = (titulo: string, intro: string, conteudo: string) => `
  <div style="font-family:Arial,sans-serif;max-width:760px;margin:0 auto;background:#f4f6fb;padding:24px;border-radius:12px">
    <div style="background:#10143d;padding:20px;border-radius:8px 8px 0 0;text-align:center">
      <img src="${LOGO_URL}" alt="Diretriz Contabilidade" style="height:80px;display:block;margin:0 auto" />
    </div>
    <div style="background:#fff;padding:24px 28px;border-radius:0 0 8px 8px;border:1px solid #dde3f0">
      <h2 style="color:#10143d;margin-top:0;border-bottom:3px solid #ed3237;padding-bottom:12px">${titulo}</h2>
      <p style="color:#374151">${intro}</p>
      ${conteudo}
      <div style="text-align:center;margin:28px 0 8px">
        <a href="${APP_URL}/rotinas/calendario" style="background:#10143d;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir calendário da equipe</a>
      </div>
    </div>
  </div>`;

async function enviar(to: string[], subject: string, html: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
    body: JSON.stringify({ from: "Diretriz <noreply@diretriz.cnt.br>", to, subject, html }),
  });
  if (!res.ok) { const e = await res.text(); console.error("Resend error:", e); return false; }
  return true;
}

Deno.serve(async () => {
  if (!RESEND_API_KEY) return resposta({ erro: "RESEND_API_KEY ausente" }, 500);
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

  // Busca em páginas (o Supabase devolve no máximo 1000 por consulta).
  // Pega quem tem qualquer prazo vencido; o prazo efetivo é conferido abaixo.
  const abertas: Linha[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase
      .from("rotinas")
      .select("id, titulo, competencia, status, data_vencimento, data_vencimento_interno, prazo_interno, empresas(razao_social), responsavel:responsavel_id(nome, email)")
      .not("status", "in", `(${FECHADAS.join(",")})`)
      .is("alerta_atraso_em", null)
      .or(`prazo_interno.lt.${hoje},data_vencimento_interno.lt.${hoje},data_vencimento.lt.${hoje}`)
      .order("data_vencimento")
      .range(de, de + 999);
    if (error) return resposta({ erro: error.message }, 500);
    abertas.push(...((data ?? []) as unknown as Linha[]));
    if (!data || data.length < 1000) break;
  }
  const atrasadas = abertas
    .filter((r) => prazo(r) < hoje)
    .sort((a, b) => prazo(a).localeCompare(prazo(b)));
  if (!atrasadas.length) return resposta({ atrasadas: 0 });

  // Cada colaborador recebe a própria lista
  const porEmail = new Map<string, Linha[]>();
  for (const r of atrasadas) {
    const e = r.responsavel?.email?.trim().toLowerCase();
    if (e) porEmail.set(e, [...(porEmail.get(e) ?? []), r]);
  }
  let colaboradores = 0;
  for (const [email, itens] of porEmail) {
    const nome = itens[0].responsavel?.nome?.split(" ")[0] ?? "";
    const ok = await enviar([email], `[Diretriz] Você tem ${itens.length} rotina(s) atrasada(s)`,
      moldura("Rotinas atrasadas", `${esc(nome ? `Olá, ${nome}! ` : "")}Estas rotinas passaram do prazo e ainda não foram concluídas:`, tabela(itens, hoje, false)));
    if (ok) colaboradores++;
  }

  // Supervisão: resumo com todos
  const okSup = await enviar(SUPERVISAO, `[Diretriz] ${atrasadas.length} rotina(s) atrasada(s) na equipe`,
    moldura("Rotinas atrasadas na equipe", `${atrasadas.length} rotina(s) passaram do prazo e ainda não foram concluídas:`, tabela(atrasadas, hoje, true)));
  if (!okSup && colaboradores === 0) return resposta({ erro: "Nenhum e-mail pôde ser enviado" }, 502);

  const ids = atrasadas.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 500) {
    await supabase.from("rotinas").update({ alerta_atraso_em: new Date().toISOString() }).in("id", ids.slice(i, i + 500));
  }
  return resposta({ atrasadas: atrasadas.length, colaboradores, supervisao: okSup });
});

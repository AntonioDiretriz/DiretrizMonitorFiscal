// Departamento Pessoal → Variáveis da Folha
// Chamada pelo banco (trigger) quando o cliente clica em "Confirmar e enviar".
// Avisa por e-mail a responsável pela competência e o e-mail de supervisão.
// Idempotente: só envia se ainda não avisou esta confirmação.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const SUPERVISAO = (Deno.env.get("FOLHA_AVISO_EMAIL") ?? "antonio@diretriz.cnt.br")
  .split(",").map((s) => s.trim()).filter(Boolean);
const APP_URL = Deno.env.get("APP_URL") || "https://diretriz-monitor-fiscal.vercel.app";
const LOGO_URL = "https://awdfeqxagqplpotjwant.supabase.co/storage/v1/object/public/obrigacoes-docs/logomarca2.jpg";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const resposta = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method !== "POST") return resposta({ erro: "Método inválido" }, 405);
  const { competencia_id } = await req.json().catch(() => ({}));
  if (typeof competencia_id !== "string" || !UUID.test(competencia_id)) return resposta({ erro: "competencia_id inválido" }, 400);

  const { data: c, error } = await supabase
    .from("dp_folha_competencias")
    .select("id, competencia, departamento, modulo, submitted_at, aviso_preenchido_em, criado_por_email, enviado_por_email, empresas(razao_social, cnpj)")
    .eq("id", competencia_id)
    .maybeSingle();
  if (error) return resposta({ erro: error.message }, 500);
  if (!c || c.modulo !== "variaveis" || !c.submitted_at) return resposta({ enviados: 0, motivo: "não confirmada" });
  if (c.aviso_preenchido_em && c.aviso_preenchido_em >= c.submitted_at) return resposta({ enviados: 0, motivo: "já avisado" });

  const { data: funcs } = await supabase.from("dp_folha_funcionarios").select("id").eq("competencia_id", c.id);
  const ids = (funcs ?? []).map((f) => f.id);
  const funcionarios = ids.length;
  const { count: lancamentos } = ids.length
    ? await supabase.from("dp_folha_lancamentos").select("funcionario_id", { count: "exact", head: true }).in("funcionario_id", ids)
    : { count: 0 };

  const responsavel = c.criado_por_email || c.enviado_por_email;
  const destinos = [...new Set([responsavel, ...SUPERVISAO].filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase()))];
  // deno-lint-ignore no-explicit-any
  const empresa = (c as any).empresas?.razao_social ?? "Empresa";
  const setor = c.departamento ? ` — ${c.departamento}` : "";
  const quando = new Date(c.submitted_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;background:#f4f6fb;padding:24px;border-radius:12px">
      <div style="background:#10143d;padding:20px;border-radius:8px 8px 0 0;text-align:center">
        <img src="${LOGO_URL}" alt="Diretriz Contabilidade" style="height:80px;display:block;margin:0 auto" />
      </div>
      <div style="background:#fff;padding:24px 28px;border-radius:0 0 8px 8px;border:1px solid #dde3f0">
        <h2 style="color:#10143d;margin-top:0;border-bottom:3px solid #ed3237;padding-bottom:12px">Variáveis da folha preenchidas</h2>
        <p style="color:#374151">O cliente confirmou o preenchimento:</p>
        <table style="font-size:14px;color:#111827;border-collapse:collapse">
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Empresa</td><td style="padding:4px 0"><b>${esc(empresa)}${esc(setor)}</b></td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Competência</td><td style="padding:4px 0"><b>${esc(c.competencia)}</b></td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Confirmado em</td><td style="padding:4px 0">${esc(quando)}</td></tr>
          <tr><td style="padding:4px 12px 4px 0;color:#6b7280">Lançamentos</td><td style="padding:4px 0">${lancamentos ?? 0} valor(es) para ${funcionarios ?? 0} colaborador(es)</td></tr>
          ${responsavel ? `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">Responsável</td><td style="padding:4px 0">${esc(responsavel)}</td></tr>` : ""}
        </table>
        <div style="text-align:center;margin:28px 0 8px">
          <a href="${APP_URL}/dp/competencia/${c.id}" style="background:#10143d;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir competência</a>
        </div>
      </div>
    </div>`;

  if (!RESEND_API_KEY) return resposta({ erro: "RESEND_API_KEY ausente" }, 500);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
    body: JSON.stringify({
      from: "Diretriz <noreply@diretriz.cnt.br>",
      to: destinos,
      subject: `[Diretriz] Variáveis preenchidas — ${empresa}${setor} (${c.competencia})`,
      html,
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    console.error("Resend error:", err);
    return resposta({ erro: err }, 502);
  }
  await supabase.from("dp_folha_competencias").update({ aviso_preenchido_em: new Date().toISOString() }).eq("id", c.id);
  return resposta({ enviados: destinos.length });
});

// Departamento Pessoal → Variáveis da Folha
// Chamada pelo banco (trigger) quando o cliente clica em "Confirmar e enviar",
// ou pela equipe no botão "Reenviar avisos" (com login).
//  • Avisa a responsável pela competência e a supervisão
//  • Manda ao cliente o comprovante do envio
// Idempotente: cada aviso só sai uma vez por confirmação (o reenvio força).
// Falhas ficam registradas em dp_folha_competencias.aviso_erro.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const SUPERVISAO = (Deno.env.get("FOLHA_AVISO_EMAIL") ?? "antonio@diretriz.cnt.br")
  .split(",").map((s) => s.trim()).filter(Boolean);
const APP_URL = Deno.env.get("APP_URL") || "https://diretriz-monitor-fiscal.vercel.app";
const LOGO_URL = "https://awdfeqxagqplpotjwant.supabase.co/storage/v1/object/public/obrigacoes-docs/logomarca2.jpg";
const REMETENTE = "Diretriz <noreply@diretriz.cnt.br>";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const resposta = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const moldura = (titulo: string, corpo: string) => `
  <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;background:#f4f6fb;padding:24px;border-radius:12px">
    <div style="background:#10143d;padding:20px;border-radius:8px 8px 0 0;text-align:center">
      <img src="${LOGO_URL}" alt="Diretriz Contabilidade" style="height:80px;display:block;margin:0 auto" />
    </div>
    <div style="background:#fff;padding:24px 28px;border-radius:0 0 8px 8px;border:1px solid #dde3f0">
      <h2 style="color:#10143d;margin-top:0;border-bottom:3px solid #ed3237;padding-bottom:12px">${titulo}</h2>
      ${corpo}
    </div>
  </div>`;
const linha = (rotulo: string, valor: string) =>
  `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">${rotulo}</td><td style="padding:4px 0">${valor}</td></tr>`;

async function enviar(to: string[], subject: string, html: string): Promise<string | null> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
    body: JSON.stringify({ from: REMETENTE, to, subject, html }),
  });
  if (res.ok) return null;
  const err = await res.text();
  console.error("Resend error:", err);
  return `Resend ${res.status}: ${err.slice(0, 300)}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return resposta({ erro: "Método inválido" }, 405);
  const corpo = await req.json().catch(() => ({}));
  const { competencia_id } = corpo;
  if (typeof competencia_id !== "string" || !UUID.test(competencia_id)) return resposta({ erro: "competencia_id inválido" }, 400);

  // Reenvio manual: só com login de alguém da equipe
  let forcar = false;
  if (corpo.reenviar === true) {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = jwt ? await supabase.auth.getUser(jwt) : { data: { user: null } };
    if (!data.user) return resposta({ erro: "Entre na plataforma para reenviar." }, 401);
    forcar = true;
  }

  const { data: c, error } = await supabase
    .from("dp_folha_competencias")
    .select("id, competencia, departamento, modulo, submitted_at, aviso_preenchido_em, cliente_aviso_em, cliente_email, criado_por_email, enviado_por_email, empresas(razao_social, cnpj, email_responsavel)")
    .eq("id", competencia_id)
    .maybeSingle();
  if (error) return resposta({ erro: error.message }, 500);
  if (!c || c.modulo !== "variaveis" || !c.submitted_at) return resposta({ enviados: 0, motivo: "competência ainda não confirmada pelo cliente" });
  if (!RESEND_API_KEY) {
    await supabase.from("dp_folha_competencias").update({ aviso_erro: "RESEND_API_KEY ausente na função" }).eq("id", c.id);
    return resposta({ erro: "RESEND_API_KEY ausente" }, 500);
  }

  const equipeFeito = !forcar && c.aviso_preenchido_em && c.aviso_preenchido_em >= c.submitted_at;
  const clienteFeito = !forcar && c.cliente_aviso_em && c.cliente_aviso_em >= c.submitted_at;

  const { data: funcs } = await supabase.from("dp_folha_funcionarios").select("id").eq("competencia_id", c.id);
  const ids = (funcs ?? []).map((f) => f.id);
  const { count: lancamentos } = ids.length
    ? await supabase.from("dp_folha_lancamentos").select("funcionario_id", { count: "exact", head: true }).in("funcionario_id", ids)
    : { count: 0 };

  // deno-lint-ignore no-explicit-any
  const emp = (c as any).empresas ?? {};
  const empresa: string = emp.razao_social ?? "Empresa";
  const setor = c.departamento ? ` — ${c.departamento}` : "";
  const quando = new Date(c.submitted_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const resumo = `${lancamentos ?? 0} valor(es) para ${ids.length} colaborador(es)`;
  const agora = new Date().toISOString();
  const erros: string[] = [];
  const resultado = { equipe: [] as string[], cliente: [] as string[] };

  // ── Equipe: responsável + supervisão ──
  if (!equipeFeito) {
    const responsavel = c.criado_por_email || c.enviado_por_email;
    const destinos = [...new Set([responsavel, ...SUPERVISAO].filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase()))];
    const html = moldura("Informação validada pelo cliente", `
      <p style="color:#374151">O gestor da empresa informou e confirmou as variáveis da folha. Já está tudo pronto na plataforma:</p>
      <table style="font-size:14px;color:#111827;border-collapse:collapse">
        ${linha("Empresa", `<b>${esc(empresa)}${esc(setor)}</b>`)}
        ${linha("Competência", `<b>${esc(c.competencia)}</b>`)}
        ${linha("Confirmado em", esc(quando))}
        ${c.cliente_email ? linha("Confirmado por", esc(c.cliente_email)) : ""}
        ${linha("Lançamentos", resumo)}
        ${responsavel ? linha("Responsável pela criação", esc(responsavel)) : ""}
      </table>
      <div style="text-align:center;margin:28px 0 8px">
        <a href="${APP_URL}/dp/competencia/${c.id}" style="background:#10143d;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir competência</a>
      </div>`);
    const err = await enviar(destinos, `[Diretriz] Informação validada — variáveis de ${empresa}${setor} (${c.competencia})`, html);
    if (err) erros.push(`Equipe: ${err}`);
    else { resultado.equipe = destinos; await supabase.from("dp_folha_competencias").update({ aviso_preenchido_em: agora }).eq("id", c.id); }
  }

  // ── Cliente: comprovante ──
  const emailCliente = [c.cliente_email, emp.email_responsavel].map((e) => (e ?? "").trim().toLowerCase()).find((e) => EMAIL.test(e));
  if (!clienteFeito && emailCliente) {
    const html = moldura("Recebemos as variáveis da folha", `
      <p style="color:#374151">Olá! Confirmamos o recebimento dos valores para a folha de pagamento:</p>
      <table style="font-size:14px;color:#111827;border-collapse:collapse">
        ${linha("Empresa", `<b>${esc(empresa)}${esc(setor)}</b>`)}
        ${linha("Competência", `<b>${esc(c.competencia)}</b>`)}
        ${linha("Enviado em", esc(quando))}
        ${linha("Lançamentos", resumo)}
      </table>
      <p style="color:#374151;margin-top:20px">Se precisar corrigir algum valor, responda a este e-mail ou fale com a equipe da Diretriz.</p>`);
    const err = await enviar([emailCliente], `Diretriz — variáveis da folha recebidas (${c.competencia})`, html);
    if (err) erros.push(`Cliente: ${err}`);
    else { resultado.cliente = [emailCliente]; await supabase.from("dp_folha_competencias").update({ cliente_aviso_em: agora }).eq("id", c.id); }
  }

  await supabase.from("dp_folha_competencias").update({ aviso_erro: erros.length ? erros.join(" | ") : null }).eq("id", c.id);
  if (erros.length) return resposta({ erro: erros.join(" | "), ...resultado }, 502);
  return resposta({
    ...resultado,
    aviso: !emailCliente ? "Cliente sem e-mail: cadastre o e-mail da empresa para ele receber o comprovante." : undefined,
  });
});

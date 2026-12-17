// Departamento Pessoal → Variáveis da Folha / VR
// Botão "Enviar ao cliente" da competência. Manda para o e-mail do gestor da
// empresa (cadastro por empresa + setor + módulo):
//   • Variáveis: o link "Clique aqui para informar" (portal do cliente). Quando o
//     gestor confirmar, a função avisar-folha-preenchida avisa o responsável pela
//     criação. A competência passa para "Enviado ao cliente".
//   • VR: a planilha em anexo (o VR não tem portal do cliente).
// Roda com o login de quem chamou: só envia competências que essa pessoa vê.
import { createClient } from "npm:@supabase/supabase-js@2";

const VERSAO = "2026-12-16-link";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const APP_URL = (Deno.env.get("APP_URL") || "https://diretriz-monitor-fiscal.vercel.app").replace(/\/+$/, "");
const LOGO_URL = "https://awdfeqxagqplpotjwant.supabase.co/storage/v1/object/public/obrigacoes-docs/logomarca2.jpg";
const REMETENTE = "Diretriz <noreply@diretriz.cnt.br>";
const MAX_BASE64 = 7_000_000; // ~5 MB de arquivo

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const resposta = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
const linha = (rotulo: string, valor: string) =>
  `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">${rotulo}</td><td style="padding:4px 0">${valor}</td></tr>`;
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method === "GET") return resposta({ versao: VERSAO });
  if (req.method !== "POST") return resposta({ erro: "Método inválido" }, 405);

  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return resposta({ erro: "Entre na plataforma para enviar." }, 401);
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: auth } = await supabase.auth.getUser(jwt);
  if (!auth.user) return resposta({ erro: "Entre na plataforma para enviar." }, 401);

  const corpo = await req.json().catch(() => ({}));
  const { competencia_id, arquivo_base64, nome_arquivo } = corpo;
  if (typeof competencia_id !== "string" || !UUID.test(competencia_id)) return resposta({ erro: "competencia_id inválido" }, 400);
  if (!RESEND_API_KEY) return resposta({ erro: "RESEND_API_KEY ausente na função" }, 500);

  const { data: c, error } = await supabase
    .from("dp_folha_competencias")
    .select("id, empresa_id, modulo, competencia, departamento, status, token, criado_por_email, empresas(razao_social, cnpj)")
    .eq("id", competencia_id)
    .maybeSingle();
  if (error) return resposta({ erro: error.message }, 500);
  if (!c) return resposta({ erro: "Competência não encontrada." }, 404);

  const variaveis = c.modulo === "variaveis";
  if (variaveis && c.status === "preenchido") {
    return resposta({ erro: "O cliente já confirmou esta competência. Clique em “Reabrir para o cliente” antes de enviar de novo." }, 409);
  }
  if (!variaveis && (typeof arquivo_base64 !== "string" || !arquivo_base64 || arquivo_base64.length > MAX_BASE64)) {
    return resposta({ erro: "Arquivo inválido ou grande demais." }, 400);
  }

  const { data: contato } = await supabase
    .from("dp_folha_contatos")
    .select("emails")
    .eq("empresa_id", c.empresa_id).eq("modulo", c.modulo).eq("departamento", c.departamento ?? "")
    .maybeSingle();
  const destinos = [...new Set((contato?.emails ?? "").split(/[,;]/).map((e: string) => e.trim().toLowerCase()).filter((e: string) => EMAIL.test(e)))];
  if (!destinos.length) return resposta({ enviados: [], motivo: "sem_contato" });

  // deno-lint-ignore no-explicit-any
  const emp = (c as any).empresas ?? {};
  const empresa: string = emp.razao_social ?? "Empresa";
  const setor = c.departamento ? ` — ${c.departamento}` : "";
  const responsavel: string = c.criado_por_email || auth.user.email || "";
  const dados = `
    <table style="font-size:14px;color:#111827;border-collapse:collapse">
      ${linha("Empresa", `<b>${esc(empresa)}${esc(setor)}</b>`)}
      ${emp.cnpj ? linha("CNPJ", esc(emp.cnpj)) : ""}
      ${linha("Competência", `<b>${esc(c.competencia)}</b>`)}
      ${responsavel ? linha("Responsável na Diretriz", esc(responsavel)) : ""}
    </table>`;

  let assunto: string, html: string;
  let anexos: { filename: string; content: string }[] | undefined;
  if (variaveis) {
    const link = `${APP_URL}/folha/${c.token}`;
    assunto = `Diretriz — informe as variáveis da folha — ${empresa}${setor} (${c.competencia})`;
    html = moldura("Variáveis da folha de pagamento", `
      <p style="color:#374151">Olá! Precisamos das variáveis da folha (comissões, horas extras, faltas…) desta competência:</p>
      ${dados}
      <div style="text-align:center;margin:28px 0">
        <a href="${link}" style="background:#ed3237;color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:16px;display:inline-block">Clique aqui para informar</a>
      </div>
      <p style="color:#374151">Preencha os valores e clique em <b>Confirmar e enviar</b>. Você recebe um comprovante e a nossa equipe é avisada na hora.</p>
      <p style="color:#6b7280;font-size:12px;margin-top:20px">Se o botão não abrir, copie este endereço no navegador:<br><a href="${link}" style="color:#10143d;word-break:break-all">${link}</a></p>
      <p style="color:#374151;margin-top:20px">Qualquer dúvida, responda a este e-mail.</p>`);
  } else {
    const nome = typeof nome_arquivo === "string" && /^[\w.\- ]{1,120}$/.test(nome_arquivo) ? nome_arquivo : "planilha.xls";
    assunto = `Diretriz — relação de VR — ${empresa}${setor} (${c.competencia})`;
    html = moldura("Relação de VR", `
      <p style="color:#374151">Olá! Segue em anexo a planilha da competência:</p>
      ${dados}
      <p style="color:#374151;margin-top:20px">Qualquer dúvida, responda a este e-mail.</p>`);
    anexos = [{ filename: nome, content: arquivo_base64 }];
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
    body: JSON.stringify({
      from: REMETENTE,
      to: destinos,
      reply_to: responsavel || undefined,
      subject: assunto,
      html,
      attachments: anexos,
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    console.error("Resend error:", err);
    return resposta({ erro: `Resend ${res.status}: ${err.slice(0, 300)}` }, 502);
  }

  const patch: Record<string, unknown> = { relatorio_enviado_em: new Date().toISOString(), relatorio_enviado_para: destinos.join(", ") };
  if (variaveis) {
    // Link enviado: o portal libera o preenchimento e já sugere o e-mail do gestor para o comprovante
    if (c.status === "rascunho") patch.status = "enviado";
    patch.enviado_por = auth.user.id;
    patch.enviado_por_email = auth.user.email ?? null;
    patch.cliente_email = destinos[0];
  }
  const { error: errUpd } = await supabase.from("dp_folha_competencias").update(patch).eq("id", c.id);
  if (errUpd) console.error("update competência:", errUpd.message);
  return resposta({ enviados: destinos, link: variaveis });
});

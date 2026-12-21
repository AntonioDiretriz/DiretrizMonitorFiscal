import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { DIAS_PADRAO, etapaDoAviso, janelaDaEtapa, normalizarDias, type Etapa } from "./etapas.ts";

const RESEND_API_KEY            = Deno.env.get("RESEND_API_KEY");
const SUPABASE_URL              = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WHATSAPP_NUMBER           = Deno.env.get("WHATSAPP_NUMBER") ?? "5581994058847";
const FUNCTIONS_BASE            = `${SUPABASE_URL.replace("https://", "https://").split(".supabase.co")[0]}.supabase.co/functions/v1`;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// ── Registra notificação e retorna o ID para rastreamento ──────────────────
async function criarNotificacao(params: {
  user_id: string;
  tipo: string;
  referencia_id: string;
  destinatario_email: string;
  destinatario_nome?: string;
  assunto?: string;
  dias_aviso: number;
}): Promise<string | null> {
  // Build insert without the 'assunto' field (column may not exist in all envs)
  const { assunto: _assunto, ...insertData } = params;
  const { data, error } = await supabase
    .from("email_notificacoes")
    .insert({ ...insertData, status: "enviado", enviado_em: new Date().toISOString() })
    .select("id")
    .single();
  if (error) { console.error("criarNotificacao:", error); return null; }
  return data?.id ?? null;
}

// ── Envia email via Resend ────────────────────────────────────────────────
async function enviarResend(to: string, subject: string, html: string): Promise<boolean> {
  if (!RESEND_API_KEY) {
    console.warn("RESEND_API_KEY not set — skipping email to", to);
    return false;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      from: "Diretriz <noreply@diretriz.cnt.br>",
      to,
      subject,
      html,
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    console.error("Resend error:", err);
  }
  return res.ok;
}

/** Envia e, se falhar, apaga o registro de "enviado" para tentar de novo no dia seguinte. */
async function sendEmail(notifId: string, to: string, subject: string, html: string): Promise<boolean> {
  const ok = await enviarResend(to, subject, html).catch((e) => { console.error("Resend:", e); return false; });
  if (!ok) await supabase.from("email_notificacoes").delete().eq("id", notifId);
  return ok;
}

// ── URL de rastreamento de abertura (pixel) ───────────────────────────────
function pixelUrl(notifId: string) {
  return `${FUNCTIONS_BASE}/track-email-open?id=${notifId}`;
}

const LOGO_URL = "https://awdfeqxagqplpotjwant.supabase.co/storage/v1/object/public/obrigacoes-docs/logomarca2.jpg";

// ── Template base de email ────────────────────────────────────────────────
function emailBase(titulo: string, corpo: string, notifId: string, cta?: { label: string; url: string }) {
  const botao = cta
    ? `<div style="text-align:center;margin:32px 0">
         <a href="${cta.url}" style="background:#25d366;color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px;display:inline-block">
           💬 ${cta.label}
         </a>
       </div>`
    : "";
  return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#f4f6fb;padding:24px;border-radius:12px">
      <div style="background:#10143d;padding:24px;border-radius:8px 8px 0 0;text-align:center">
        <img src="${LOGO_URL}" alt="Diretriz Contabilidade" style="height:100px;display:block;margin:0 auto" />
      </div>
      <div style="background:#fff;padding:28px 32px;border-radius:0 0 8px 8px;border:1px solid #dde3f0">
        <h2 style="color:#10143d;margin-top:0;border-bottom:3px solid #ed3237;padding-bottom:12px">${titulo}</h2>
        ${corpo}
        ${botao}
        <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
        <p style="color:#9ca3af;font-size:12px;text-align:center">
          Diretriz Contabilidade e Consultoria · <a href="https://diretriz.cnt.br" style="color:#1a2456">diretriz.cnt.br</a>
        </p>
      </div>
      <img src="${pixelUrl(notifId)}" width="1" height="1" style="display:none" />
    </div>`;
}

serve(async () => {
  const today   = new Date();
  const fmt     = (d: Date) => d.toISOString().split("T")[0];
  const todayStr = fmt(today);

  // Dias de aviso escolhidos por cada escritório (sem configuração: 30, 15 e 7)
  const { data: configs, error: erroConfig } = await supabase.from("avisos_config").select("user_id, tipo, dias");
  if (erroConfig) console.error("avisos_config (usando o padrão):", erroConfig);
  const { data: membros } = await supabase.from("usuarios_perfil").select("user_id, escritorio_owner_id").not("user_id", "is", null);
  const donoDe = new Map((membros ?? []).map((m: any) => [m.user_id, m.escritorio_owner_id]));
  const diasDe = new Map((configs ?? []).map((c: any) => [`${c.user_id}|${c.tipo}`, normalizarDias(c.dias)]));
  const diasAviso = (userId: string, tipo: string) => diasDe.get(`${donoDe.get(userId) ?? userId}|${tipo}`) ?? DIAS_PADRAO;
  const maiorAviso = Math.max(DIAS_PADRAO[0], ...[...diasDe.values()].map((d) => d[0]));
  const maxDate  = new Date(today); maxDate.setDate(today.getDate() + maiorAviso + 2);

  const nivelPorDias = (dias: number) => dias <= 7 ? "critico" : "aviso";

  const getTier = (dateStr: string, dias?: number[]) => etapaDoAviso(todayStr, dateStr, dias);

  // Já saiu aviso desta etapa no ciclo atual? Em erro de leitura, não arrisca repetir o e-mail.
  async function jaEnviou(referenciaId: string, tier: Etapa): Promise<boolean> {
    const janela = new Date(today); janela.setDate(today.getDate() - janelaDaEtapa(tier));
    const { data, error } = await supabase
      .from("email_notificacoes")
      .select("id")
      .eq("referencia_id", referenciaId)
      .gte("dias_aviso", tier.de)
      .lte("dias_aviso", tier.ate)
      .gte("enviado_em", janela.toISOString())
      .limit(1);
    if (error) { console.error("jaEnviou:", error); return true; }
    return (data?.length ?? 0) > 0;
  }

  // ── Certidões vencendo ──────────────────────────────
  const { data: certidoes } = await supabase
    .from("certidoes")
    .select("*, empresas(razao_social, email_responsavel)")
    .gte("data_validade", todayStr)
    .lte("data_validade", fmt(maxDate))
    .in("status", ["regular", "vencendo"]);

  for (const cert of certidoes ?? []) {
    const email = cert.empresas?.email_responsavel;
    if (!email) continue;
    const t = getTier(cert.data_validade, diasAviso(cert.user_id, "certidao"));
    if (!t) continue;
    if (await jaEnviou(cert.id, t.tier)) continue;
    const { dias } = t;
    const razao = cert.empresas?.razao_social ?? "";
    const assunto = `[Diretriz] Certidão vencendo em ${dias} dias — ${razao}`;

    const notifId = await criarNotificacao({
      user_id: cert.user_id, tipo: "certidao", referencia_id: cert.id,
      destinatario_email: email, assunto, dias_aviso: dias,
    });
    if (!notifId) continue;

    const enviado = await sendEmail(notifId, email, assunto, emailBase(
      `Certidão vencendo em ${dias} dias`,
      `<p>Olá,</p>
       <p>A certidão <strong>${cert.tipo.replace(/_/g, " ").toUpperCase()}</strong> da empresa
       <strong>${razao}</strong> vence em <strong>${dias} dias</strong> (${cert.data_validade}).</p>
       <p>Acesse o sistema para acompanhar a renovação.</p>`,
      notifId
    ));
    if (!enviado) continue;

    await supabase.from("alertas").insert({
      user_id: cert.user_id, empresa_id: cert.empresa_id, certidao_id: cert.id,
      nivel: nivelPorDias(dias),
      titulo: `Certidão vencendo em ${dias} dias`,
      mensagem: `A certidão ${cert.tipo} de ${razao} vence em ${dias} dias (${cert.data_validade}).`,
      acao_recomendada: "Renove a certidão antes do vencimento para evitar irregularidades.",
    });
  }

  // ── Certificados Digitais vencendo ──────────────────
  const { data: certificados } = await supabase
    .from("certificados")
    .select("*")
    .gte("data_vencimento", todayStr)
    .lte("data_vencimento", fmt(maxDate));

  for (const cert of certificados ?? []) {
    if (!cert.email_cliente) continue;
    const t = getTier(cert.data_vencimento, diasAviso(cert.user_id, "certificado"));
    if (!t) continue;
    if (await jaEnviou(cert.id, t.tier)) continue;
    const { dias } = t;
    const assunto = `[Diretriz] Certificado Digital vencendo em ${dias} dias — ${cert.empresa}`;
    const waMsg   = `Olá! Sou da Diretriz Contabilidade. O certificado digital ${cert.tipo} da empresa ${cert.empresa} vence em ${dias} dias (${cert.data_vencimento}). Podemos agendar a renovação?`;

    const notifId = await criarNotificacao({
      user_id: cert.user_id, tipo: "certificado", referencia_id: cert.id,
      destinatario_email: cert.email_cliente, destinatario_nome: cert.empresa,
      assunto, dias_aviso: dias,
    });
    if (!notifId) continue;

    const enviado = await sendEmail(notifId, cert.email_cliente, assunto, emailBase(
      `Certificado Digital vencendo em ${dias} dias`,
      `<p>Olá,</p>
       <p>O <strong>Certificado Digital ${cert.tipo}</strong> da empresa
       <strong>${cert.empresa}</strong> vence em <strong>${dias} dias</strong>
       (${cert.data_vencimento}).</p>
       <p>Entre em contato conosco para agendar a renovação com antecedência e evitar interrupções nos seus serviços digitais.</p>`,
      notifId,
      { label: "Falar no WhatsApp", url: `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(waMsg)}` }
    ));
    if (!enviado) continue;

    await supabase.from("alertas").insert({
      user_id: cert.user_id, empresa_id: cert.empresa_id ?? null,
      nivel: nivelPorDias(dias),
      titulo: `Certificado digital vencendo em ${dias} dias — ${cert.empresa}`,
      mensagem: `O certificado ${cert.tipo} de ${cert.empresa} vence em ${dias} dias (${cert.data_vencimento}).`,
      acao_recomendada: "Providencie a renovação do certificado digital.",
    });
  }

  // ── Caixas Postais vencendo ─────────────────────────
  const { data: caixas } = await supabase
    .from("caixas_postais")
    .select("*")
    .gte("data_vencimento", todayStr)
    .lte("data_vencimento", fmt(maxDate))
    .eq("contrato_status", "ativo");

  for (const caixa of caixas ?? []) {
    const t = getTier(caixa.data_vencimento, diasAviso(caixa.user_id, "caixa_postal"));
    if (!t) continue;
    if (await jaEnviou(caixa.id, t.tier)) continue;
    const { dias } = t;
    const assunto = `[Diretriz] Caixa Postal vencendo em ${dias} dias — ${caixa.empresa}`;
    const waMsg   = `Olá! Sou da Diretriz Contabilidade. O contrato da Caixa Postal nº ${caixa.numero} da empresa ${caixa.empresa} vence em ${dias} dias (${caixa.data_vencimento}). Podemos providenciar a renovação?`;

    if (caixa.email_responsavel) {
      const notifId = await criarNotificacao({
        user_id: caixa.user_id, tipo: "caixa_postal", referencia_id: caixa.id,
        destinatario_email: caixa.email_responsavel, destinatario_nome: caixa.empresa,
        assunto, dias_aviso: dias,
      });
      if (notifId) {
        await sendEmail(notifId, caixa.email_responsavel, assunto, emailBase(
          `Caixa Postal vencendo em ${dias} dias`,
          `<p>Olá,</p>
           <p>O contrato da <strong>Caixa Postal nº ${caixa.numero}</strong> da empresa
           <strong>${caixa.empresa}</strong> vence em <strong>${dias} dias</strong>
           (${caixa.data_vencimento}).</p>
           <p>Entre em contato conosco para renovar o contrato com antecedência e manter o endereço postal ativo.</p>`,
          notifId,
          { label: "Falar no WhatsApp", url: `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(waMsg)}` }
        ));
      }
    }

    const { data: alertaCaixaExist } = await supabase.from("alertas")
      .select("id").eq("user_id", caixa.user_id)
      .ilike("titulo", `%Caixa Postal%${caixa.numero}%`)
      .eq("resolvida", false).limit(1);
    if (!alertaCaixaExist || alertaCaixaExist.length === 0) {
      await supabase.from("alertas").insert({
        user_id: caixa.user_id, empresa_id: caixa.empresa_id ?? null,
        nivel: nivelPorDias(dias),
        titulo: `Caixa Postal nº ${caixa.numero} vencendo em ${dias} dias — ${caixa.empresa}`,
        mensagem: `O contrato da Caixa Postal nº ${caixa.numero} de ${caixa.empresa} vence em ${dias} dias (${caixa.data_vencimento}).`,
        acao_recomendada: "Renove o contrato da caixa postal antes do vencimento.",
      });
    }
  }

  // ── Contas a Pagar vencendo nos próximos 7 dias ──────────────────────────
  const in7cp = new Date(today); in7cp.setDate(today.getDate() + 7);
  const { data: contasPagar } = await supabase
    .from("contas_pagar")
    .select("*, empresas(razao_social, email_responsavel)")
    .gte("data_vencimento", todayStr)
    .lte("data_vencimento", fmt(in7cp))
    .in("status", ["pendente", "aprovado"]);

  for (const conta of contasPagar ?? []) {
    const t = getTier(conta.data_vencimento);
    if (!t) continue;
    if (await jaEnviou(conta.id, t.tier)) continue;
    const { dias } = t;
    const email = conta.empresas?.email_responsavel;
    if (email) {
      const assunto = `[Diretriz] Conta a pagar vencendo em ${dias} dias — ${conta.fornecedor}`;
      const notifId = await criarNotificacao({
        user_id: conta.user_id, tipo: "conta_pagar", referencia_id: conta.id,
        destinatario_email: email, assunto, dias_aviso: dias,
      });
      if (notifId) {
        await sendEmail(notifId, email, assunto, emailBase(
          `Conta a pagar vencendo em ${dias} dias`,
          `<p>Olá,</p>
           <p>A conta a pagar para <strong>${conta.fornecedor}</strong>
           no valor de <strong>R$ ${Number(conta.valor).toFixed(2).replace(".", ",")}</strong>
           vence em <strong>${dias} dias</strong> (${conta.data_vencimento}).</p>
           <p>Acesse o sistema para registrar o pagamento.</p>`,
          notifId
        ));
      }
    }

    const titulo = `Conta a pagar: ${conta.fornecedor} vence em ${dias} dias`;
    const { data: jaExiste } = await supabase
      .from("alertas").select("id")
      .eq("user_id", conta.user_id).eq("titulo", titulo).eq("resolvida", false).limit(1);
    if (!jaExiste || jaExiste.length === 0) {
      await supabase.from("alertas").insert({
        user_id: conta.user_id, empresa_id: conta.empresa_id,
        nivel: dias <= 3 ? "critico" : "aviso", titulo,
        mensagem: `Conta a pagar para ${conta.fornecedor} no valor de R$ ${Number(conta.valor).toFixed(2).replace(".", ",")} vence em ${dias} dias (${conta.data_vencimento}).`,
        acao_recomendada: "Registre o pagamento antes do vencimento para evitar juros.",
      });
    }
  }

  // ── Aniversários de Sócios ────────────────────────────────────────────────
  const todayMM = String(today.getMonth() + 1).padStart(2, "0");
  const todayDD = String(today.getDate()).padStart(2, "0");

  const { data: todosSocios } = await supabase
    .from("socios")
    .select("*, empresas(razao_social, email_responsavel)")
    .not("data_nascimento", "is", null);

  const aniversariantes = (todosSocios ?? []).filter((s: any) => {
    if (!s.data_nascimento) return false;
    const [, mm, dd] = (s.data_nascimento as string).split("-");
    return mm === todayMM && dd === todayDD;
  });

  for (const socio of aniversariantes) {
    const tituloAlerta = `Aniversário hoje: ${socio.nome}`;
    const { data: jaExiste } = await supabase
      .from("alertas").select("id")
      .eq("user_id", socio.user_id).eq("titulo", tituloAlerta)
      .gte("created_at", fmt(today)).limit(1);
    if (jaExiste && jaExiste.length > 0) continue;

    await supabase.from("alertas").insert({
      user_id: socio.user_id, empresa_id: socio.empresa_id, nivel: "info",
      titulo: tituloAlerta,
      mensagem: `Hoje é aniversário de ${socio.nome}, sócio de ${socio.empresas?.razao_social}. Não se esqueça de parabenizá-lo!`,
      acao_recomendada: "Envie uma mensagem de parabéns ao sócio.",
    });

    const { data: ownerData } = await supabase.auth.admin.getUserById(socio.user_id);
    const ownerEmail = ownerData?.user?.email;
    if (ownerEmail) {
      const idade = today.getFullYear() - Number((socio.data_nascimento as string).split("-")[0]);
      const assunto = `[Diretriz] Aniversário hoje: ${socio.nome} (${socio.empresas?.razao_social})`;
      const notifId = await criarNotificacao({
        user_id: socio.user_id, tipo: "aniversario", referencia_id: socio.id,
        destinatario_email: ownerEmail, assunto, dias_aviso: 0,
      });
      if (notifId) {
        await sendEmail(notifId, ownerEmail, assunto, emailBase(
          `Aniversário hoje: ${socio.nome}`,
          `<p>Olá,</p>
           <p>Hoje é aniversário de <strong>${socio.nome}</strong>, sócio de
           <strong>${socio.empresas?.razao_social}</strong>
           ${socio.cargo ? `(${socio.cargo})` : ""} — <strong>${idade} anos</strong>.</p>
           ${socio.email ? `<p>E-mail do sócio: <a href="mailto:${socio.email}">${socio.email}</a></p>` : ""}
           <p>Não se esqueça de enviar os parabéns!</p>`,
          notifId
        ));
      }
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      certidoes:       certidoes?.length    ?? 0,
      certificados:    certificados?.length ?? 0,
      caixas:          caixas?.length       ?? 0,
      contas_pagar:    contasPagar?.length  ?? 0,
      aniversariantes: aniversariantes.length,
    }),
    { headers: { "Content-Type": "application/json" } }
  );
});

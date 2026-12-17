// @ts-nocheck
// Fichier généré à partir de supabase/functions/send-invitation (tools : esbuild). Pour l'éditeur de fonctions de Supabase.

// supabase/functions/send-invitation/index.ts
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
var SUPABASE_URL = Deno.env.get("SUPABASE_URL");
var envKey = (json2, legacy) => {
  try {
    const k = JSON.parse(Deno.env.get(json2) || "{}").default;
    if (k) return k;
  } catch {
  }
  return Deno.env.get(legacy);
};
var ANON_KEY = envKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
var SERVICE_KEY = envKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
var SITE_URL = (Deno.env.get("SITE_URL") || "").replace(/\/+$/, "");
var RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
var MAIL_FROM = Deno.env.get("MAIL_FROM") || "E-Team Manager <no-reply@example.com>";
var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function cors(req) {
  const origin = req.headers.get("Origin") || "";
  const allowed = SITE_URL ? new URL(SITE_URL).origin : "";
  return {
    "Access-Control-Allow-Origin": origin && origin === allowed ? origin : allowed || "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
}
var json = (req, body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
var escHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "method_not_allowed" }, 405);
  if (!SITE_URL) return json(req, { error: "site_url_not_configured" }, 500);
  const auth = req.headers.get("Authorization") || "";
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json(req, { error: "unauthorized" }, 401);
  let body = {};
  try {
    body = await req.json();
  } catch {
    return json(req, { error: "bad_request" }, 400);
  }
  const email = String(body.email || "").trim().toLowerCase();
  const url = String(body.invite_url || "");
  if (!EMAIL_RE.test(email) || email.length > 200) return json(req, { error: "bad_email" }, 400);
  if (!url.startsWith(`${SITE_URL}/`) || !/[?&]invite=[A-Za-z0-9_-]{20,100}$/.test(url) || url.length > 500) return json(req, { error: "bad_url" }, 400);
  const { data: allowed } = await userClient.rpc("has_perm", { p_org: body.org_id, p_perm: "members.manage", p_team: null });
  const { data: member } = await userClient.rpc("is_org_member", { p_org: body.org_id });
  if (allowed !== true && member !== true) return json(req, { error: "forbidden" }, 403);
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 15 * 6e4).toISOString();
  let invQuery = admin.from("invitations").select("id").eq("org_id", body.org_id).eq("email", email).is("revoked_at", null).gte("created_at", since);
  if (allowed !== true) invQuery = invQuery.eq("created_by", user.id);
  const { data: inv } = await invQuery.limit(1).maybeSingle();
  if (!inv) return json(req, { error: "no_matching_invitation" }, 403);
  const { data: org } = await admin.from("organizations").select("name").eq("id", body.org_id).single();
  const { data: me } = await admin.from("profiles").select("display_name").eq("id", user.id).single();
  const fr = (body.locale || "en").startsWith("fr");
  const orgName = org?.name || "E-Team Manager";
  const inviter = me?.display_name || "";
  if (RESEND_API_KEY) {
    const subject = fr ? `${inviter} vous invite \xE0 rejoindre ${orgName}` : `${inviter} invited you to join ${orgName}`;
    const cta = fr ? "Rejoindre l\u2019\xE9quipe" : "Join the team";
    const intro = fr ? `${escHtml(inviter)} vous invite \xE0 rejoindre <strong>${escHtml(orgName)}</strong> sur E-Team Manager.` : `${escHtml(inviter)} invited you to join <strong>${escHtml(orgName)}</strong> on E-Team Manager.`;
    const note = fr ? "Ce lien est personnel et expire bient\xF4t." : "This link is personal and expires soon.";
    const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0F1324">
      <p style="font-size:16px;line-height:1.5">${intro}</p>
      <p><a href="${escHtml(url)}" style="display:inline-block;background:#7C5CFF;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">${cta}</a></p>
      <p style="font-size:13px;color:#6E7596">${note}</p></div>`;
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: MAIL_FROM, to: [email], subject, html, text: `${subject}

${url}` })
    });
    if (!r.ok) return json(req, { error: "send_failed" }, 502);
    return json(req, { ok: true, via: "resend" });
  }
  const { data: existing } = await admin.rpc("user_exists_by_email", { p_email: email });
  if (existing === true) {
    const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { error } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: url } });
    if (error) return json(req, { error: "send_failed", detail: error.message }, 502);
  } else {
    const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: url, data: { invited_to: orgName } });
    if (error) return json(req, { error: "send_failed", detail: error.message }, 502);
  }
  return json(req, { ok: true, via: "supabase" });
});

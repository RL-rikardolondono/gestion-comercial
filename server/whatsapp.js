// WhatsApp (API oficial de WhatsApp Business en la nube, de Meta) para cada empresa, con su propio número.
// El administrador pulsa «Conectar WhatsApp», en la ventana de Meta crea o elige su cuenta de WhatsApp Business
// y registra el número (le llega un código por SMS o llamada). Agente-IA guarda (cifrado) el token de esa empresa,
// se suscribe a sus mensajes y SofIA responde. Cada empresa paga a Meta con su propia tarjeta lo que Meta cobre.
// Variables en Render: META_APP_ID, META_APP_SECRET (las mismas de Facebook) y META_WA_CONFIG_ID
// (configuración «Registro insertado de WhatsApp» del inicio de sesión para empresas de la app de Meta).
// Agregar en Meta la dirección de regreso: https://api-comercial.skynetgenesis.com/wa/volver
const crypto = require("crypto");
const db = require("./db");
const meta = require("./meta");

const V = () => process.env.GRAPH_VERSION || "v22.0";
const GRAPH = () => `https://graph.facebook.com/${V()}`;
const API_BASE = () => (process.env.PUBLIC_API || "https://api-comercial.skynetgenesis.com").replace(/\/$/, "");
const APP = () => (process.env.APP_ORIGIN || "").split(",")[0].trim() || "https://agente-ia.skynetgenesis.com";
const listo = () => !!(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_WA_CONFIG_ID);
const volver = () => `${API_BASE()}/wa/volver`;
const PLANES = ["pro", "empresarial", "whatsapp"]; // «whatsapp» = Plan solo WhatsApp
const digits = (s) => String(s || "").replace(/\D/g, "");

async function g(path, token, method = "GET", body) {
  const r = await fetch(`${GRAPH()}/${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) { const e = new Error(j?.error?.error_user_msg || j?.error?.message || `Meta ${r.status}`); e.code = j?.error?.code; throw e; }
  return j;
}

function urlDialogo(tid, uid) {
  const p = new URLSearchParams({ client_id: process.env.META_APP_ID, redirect_uri: volver(), state: meta.estado(tid, uid), response_type: "code",
    config_id: process.env.META_WA_CONFIG_ID, override_default_response_type: "true",
    extras: JSON.stringify({ setup: {}, featureType: "", sessionInfoVersion: "3" }) });
  return `https://www.facebook.com/${V()}/dialog/oauth?${p}`;
}

// Cuentas de WhatsApp Business que la empresa autorizó y sus números
async function cuentasDe(token) {
  const app = `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`;
  const d = await g(`debug_token?input_token=${encodeURIComponent(token)}`, app);
  const ids = new Set();
  for (const s of d.data?.granular_scopes || []) if (/^whatsapp_business_(management|messaging)$/.test(s.scope)) for (const x of s.target_ids || []) ids.add(String(x));
  const out = [];
  for (const waba of ids) {
    const n = await g(`${waba}/phone_numbers?fields=id,display_phone_number,verified_name,code_verification_status`, token).catch(() => ({ data: [] }));
    for (const x of n.data || []) out.push({ waba, id: x.id, numero: x.display_phone_number || "", nombre: x.verified_name || "" });
  }
  return out;
}

async function activar(tid, num) {
  const c = await db.getDoc(`tenants/${tid}/config/connections`); const d = c.exists ? { ...c.data } : {};
  d.whatsapp = { ...(d.whatsapp || {}), status: "activo", activatedAt: Date.now(), via: "meta", data: { numero: num.numero, nombre: num.nombre } };
  await db.setDoc(`tenants/${tid}/config/connections`, d);
}
async function desconectar(tid) {
  const s = await db.getSecrets(tid);
  if (s.wa_waba && s.wa_token) await g(`${s.wa_waba}/subscribed_apps`, s.wa_token, "DELETE").catch(() => {});
  for (const k of ["wa_phone_id", "wa_token", "wa_waba", "wa_numero", "wa_nombre", "wa_pend"]) await db.setSecret(tid, k, null);
  const c = await db.getDoc(`tenants/${tid}/config/connections`);
  if (c.exists && c.data.whatsapp) await db.setDoc(`tenants/${tid}/config/connections`, { ...c.data, whatsapp: { ...c.data.whatsapp, status: "none", activatedAt: 0, via: "" } });
}

// Envío de texto (solo dentro de las 24 h siguientes al último mensaje del cliente: regla de Meta)
async function enviar(sec, to, text) {
  if (!sec.wa_phone_id || !sec.wa_token) throw new Error("WhatsApp no está conectado");
  const j = await g(`${sec.wa_phone_id}/messages`, sec.wa_token, "POST", { messaging_product: "whatsapp", recipient_type: "individual", to: digits(to), type: "text", text: { preview_url: true, body: String(text).slice(0, 4000) } });
  return (j.messages && j.messages[0] && j.messages[0].id) || "ok";
}

// Mensajes entrantes (aviso de Meta con object = whatsapp_business_account)
const TIPO = { image: "[Imagen]", audio: "[Nota de voz]", video: "[Video]", document: "[Documento]", sticker: "[Sticker]", location: "[Ubicación]", contacts: "[Contacto]" };
async function entrantes(body, { engine, tenantOk }) {
  for (const entry of body.entry || []) for (const c of entry.changes || []) {
    if (c.field !== "messages") continue;
    const v = c.value || {}; const pid = v.metadata && v.metadata.phone_number_id; if (!pid || !v.messages) continue;
    const tid = await db.findTenantBySecret("wa_phone_id", String(pid)); if (!tid || !(await tenantOk(tid))) continue;
    const nombres = Object.fromEntries((v.contacts || []).map((x) => [x.wa_id, (x.profile && x.profile.name) || ""]));
    for (const m of v.messages) {
      if (!m.from) continue;
      const text = m.type === "text" ? (m.text && m.text.body) || "" : m.type === "button" ? (m.button && m.button.text) || "" : m.type === "interactive" ? ((m.interactive && (m.interactive.button_reply || m.interactive.list_reply)) || {}).title || "" : TIPO[m.type] || "[Mensaje]";
      const tel = digits(m.from);
      await engine.handleInbound(tid, { channel: "whatsapp", key: "wa:" + tel, phone: tel.length > 10 && tel.startsWith("57") ? tel.slice(2) : tel, name: nombres[m.from] || "", text: text || "[Mensaje]", extId: "wa:" + m.id });
    }
  }
}

function routes(app) {
  app.get("/wa/volver", async (req, res) => {
    const ir = (q) => res.redirect(`${APP()}/#conexiones?wa=${q}`);
    const st = meta.leerEstado(req.query.state); if (!st) return ir("vencido");
    if (req.query.error || !req.query.code) return ir("cancelado");
    try {
      const p = new URLSearchParams({ client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET, redirect_uri: volver(), code: req.query.code });
      const r = await fetch(`${GRAPH()}/oauth/access_token?${p}`); const j = await r.json();
      if (!j.access_token) throw new Error(j?.error?.message || "sin token");
      const nums = await cuentasDe(j.access_token);
      if (!nums.length) return ir("sinnumero");
      await db.setSecret(st.tid, "wa_pend", JSON.stringify({ at: Date.now(), token: j.access_token, nums }));
      ir(nums.length === 1 ? "uno" : "elegir");
    } catch (e) { console.error("wa volver", e.message); ir("error"); }
  });
}

function apiRoutes(app) {
  const soloAdmin = (req, res) => {
    if (req.user.demo) { res.status(403).json({ error: "En la demostración no se conectan números reales." }); return false; }
    if (req.user.role !== "admin" && !req.user.staff) { res.status(403).json({ error: "Solo el administrador de la empresa." }); return false; }
    return true;
  };
  const tidDe = (req) => (req.user.staff && req.body?.tid) || req.query.tid || req.user.tid;
  const planOk = async (tid) => { const t = await db.getDoc(`tenants/${tid}`); return t.exists && (t.data.interna || PLANES.includes(t.data.plan)) && !require("./cobro").cerrada(t.data); };
  const pend = (s) => { try { const p = s.wa_pend ? JSON.parse(s.wa_pend) : null; return p && Date.now() - p.at < 30 * 60000 ? p : null; } catch { return null; } };

  app.get("/api/wa/estado", async (req, res) => {
    const tid = tidDe(req); const s = await db.getSecrets(tid); const p = pend(s);
    res.json({ listo: listo(), plan: await planOk(tid), conectado: !!(s.wa_phone_id && s.wa_token), numero: s.wa_numero || "", nombre: s.wa_nombre || "",
      pendientes: p ? p.nums.map((x) => ({ id: x.id, numero: x.numero, nombre: x.nombre })) : null });
  });
  app.post("/api/wa/conectar", async (req, res) => {
    if (!soloAdmin(req, res)) return;
    if (!listo()) return res.status(503).json({ error: "La conexión de WhatsApp todavía no está habilitada por SkyNet Genesis." });
    const tid = tidDe(req); if (!(await planOk(tid))) return res.status(403).json({ error: "WhatsApp está en los planes Solo WhatsApp, Profesional y Empresarial, con la cuenta al día." });
    res.json({ url: urlDialogo(tid, req.user.id) });
  });
  app.post("/api/wa/elegir", async (req, res) => {
    if (!soloAdmin(req, res)) return;
    const tid = tidDe(req); const s = await db.getSecrets(tid); const p = pend(s);
    if (!p) return res.status(410).json({ error: "La autorización venció. Pulse otra vez «Conectar WhatsApp»." });
    const num = p.nums.find((x) => x.id === String(req.body?.id || "")) || (p.nums.length === 1 ? p.nums[0] : null);
    if (!num) return res.status(400).json({ error: "Elija el número." });
    const otra = await db.findTenantBySecret("wa_phone_id", num.id);
    if (otra && otra !== tid) return res.status(409).json({ error: "Ese número ya está conectado a otra empresa en Agente-IA." });
    try {
      await g(`${num.waba}/subscribed_apps`, p.token, "POST");
      // Registrar el número en la nube de WhatsApp (si ya estaba registrado, Meta lo avisa y se sigue)
      const pin = String(crypto.randomInt(100000, 999999));
      await g(`${num.id}/register`, p.token, "POST", { messaging_product: "whatsapp", pin }).catch((e) => { if (!/already|registrad/i.test(e.message)) throw e; });
    } catch (e) { return res.status(502).json({ error: "Meta no dejó conectar el número: " + e.message }); }
    if (s.wa_waba && s.wa_waba !== num.waba && s.wa_token) await g(`${s.wa_waba}/subscribed_apps`, s.wa_token, "DELETE").catch(() => {});
    await db.setSecret(tid, "wa_phone_id", num.id); await db.setSecret(tid, "wa_token", p.token); await db.setSecret(tid, "wa_waba", num.waba);
    await db.setSecret(tid, "wa_numero", num.numero); await db.setSecret(tid, "wa_nombre", num.nombre); await db.setSecret(tid, "wa_pend", null);
    await activar(tid, num);
    res.json({ ok: true, numero: num.numero, nombre: num.nombre });
  });
  // Conexión directa (solo SkyNet Genesis): número registrado en el portafolio de SkyNet Genesis con token permanente de usuario del sistema
  app.post("/api/wa/manual", async (req, res) => {
    if (!req.user.staff) return res.status(403).json({ error: "Solo SkyNet Genesis." });
    const tid = String(req.body?.tid || ""); const pid = digits(req.body?.phone_id); const waba = digits(req.body?.waba); const token = String(req.body?.token || "").trim();
    if (!tid || !pid || !waba || token.length < 20) return res.status(400).json({ error: "Faltan datos." });
    const otra = await db.findTenantBySecret("wa_phone_id", pid);
    if (otra && otra !== tid) return res.status(409).json({ error: "Ese número ya está conectado a otra empresa en Agente-IA." });
    let num;
    try {
      const n = await g(`${pid}?fields=display_phone_number,verified_name`, token);
      num = { id: pid, waba, numero: n.display_phone_number || "", nombre: n.verified_name || "" };
    } catch (e) { return res.status(502).json({ error: "Meta no aceptó el token: " + e.message }); }
    // La suscripción a los mensajes ya puede estar hecha en Meta (interruptor «Suscribir webhooks»); si falla, se sigue
    await g(`${waba}/subscribed_apps`, token, "POST").catch((e) => console.error("wa manual subscribed_apps", e.message));
    await db.setSecret(tid, "wa_phone_id", pid); await db.setSecret(tid, "wa_token", token); await db.setSecret(tid, "wa_waba", waba);
    await db.setSecret(tid, "wa_numero", num.numero); await db.setSecret(tid, "wa_nombre", num.nombre); await db.setSecret(tid, "wa_pend", null);
    await activar(tid, num);
    res.json({ ok: true, numero: num.numero, nombre: num.nombre });
  });
  app.post("/api/wa/desconectar", async (req, res) => { if (!soloAdmin(req, res)) return; await desconectar(tidDe(req)); res.json({ ok: true }); });
}

module.exports = { routes, apiRoutes, enviar, entrantes, desconectar, urlDialogo, cuentasDe, listo };

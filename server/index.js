// Agente-IA — servidor
const express = require("express");
const path = require("path");
const db = require("./db");
const auth = require("./auth");
const docs = require("./docs");
const ai = require("./ai");
const engine = require("./engine");
const pub = require("./public");
const cobro = require("./cobro");
const crypto = require("crypto");
const ch = require("./channels");
const bold = require("./bold");

// En Render las claves se generan solas; sin ellas el servidor no arranca (no se usan claves por defecto)
if (process.env.RENDER && (!process.env.JWT_SECRET || !process.env.SECRET_KEY)) { console.error("Faltan JWT_SECRET o SECRET_KEY"); process.exit(1); }
process.on("unhandledRejection", (e) => console.error("promesa sin manejar", e && e.message));
const app = require("./async").proteger(express());
app.disable("x-powered-by");
app.set("trust proxy", 1); // Render pone un proxy delante: la IP real es la última que agrega ese proxy
app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => { req.rawBody = buf; } }));

// CORS para la app publicada en GitHub Pages (APP_ORIGIN, varios separados por coma)
const origins = (process.env.APP_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
app.use("/api", (req, res, next) => {
  // Las entradas públicas (chat de la página de cada empresa, formulario, API) traen su propio CORS abierto en public.js
  if (/^\/(public|v1)\//.test(req.path) && !/^\/public\/registro$/.test(req.path)) return next();
  const o = req.headers.origin;
  if (o && (origins.includes(o) || origins.includes("*"))) { res.set("Access-Control-Allow-Origin", o); res.set("Vary", "Origin"); res.set("Access-Control-Allow-Headers", "Content-Type, Authorization"); res.set("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS"); }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// Salud: no toca la base de datos (para que Neon pueda dormir). Con ?db=1 sí la revisa.
app.get("/salud", async (req, res) => {
  res.set("Access-Control-Allow-Origin", "*"); // la pantalla de ingreso lo consulta para despertar el servidor
  try { if (req.query.db) await db.pool.query("SELECT 1"); res.json({ ok: true, ia: process.env.AI_ENABLED === "true", correo: !!(process.env.BREVO_API_KEY || process.env.SMTP_URL), meta: !!process.env.META_VERIFY_TOKEN, respuestas: req.query.correo ? { webhook: !!(await db.kvGet("inbound:ok")), mx: await require("./correo").mxListo(), error: (await db.kvGet("inbound:err")) || undefined } : undefined }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
// Despertador: un servicio gratuito (cron-job.org) llama esta dirección cada 10 minutos.
// Mantiene despierto el servidor y revisa si hay seguimientos, cobros o citas por enviar.
// No necesita clave (no devuelve datos): solo despierta el servidor y, como mucho una vez cada 4 minutos, revisa lo pendiente.
let cronAt = 0;
app.get("/api/cron", async (req, res) => {
  if (Date.now() - cronAt < 4 * 60000) return res.json({ ok: true, despierto: true });
  cronAt = Date.now();
  try { await engine.tick(); res.json({ ok: true }); }
  catch (e) { console.error("cron", e.message); res.status(500).json({ ok: false }); }
});

// Entradas públicas (webhooks, chat web, formulario, API)
require("./correo").routes(app); // respuestas por correo (antes de la sesión: lo llama Brevo)
app.use(pub.router());
require("./whatsapp").routes(app); // WhatsApp: Meta vuelve aquí tras el registro del número
require("./meta").routes(app); // Meta vuelve aquí tras la autorización (Conectar con Facebook) y avisos de borrado de datos

// Sesión
app.post("/api/auth/login", async (req, res) => {
  const r = await auth.login(req.body?.email, req.body?.password, req.ip);
  if (r && r.blocked) return res.status(429).json({ error: "Demasiados intentos fallidos. Espere 15 minutos e intente de nuevo." });
  if (!r) return res.status(401).json({ error: "Correo o contraseña incorrectos." });
  res.json(r);
});
app.post("/api/auth/demo", async (req, res) => {
  const r = await auth.demoLogin(String(req.body?.role || "admin"));
  if (!r) return res.status(404).json({ error: "La demostración no está activa." });
  res.json(r);
});
app.post("/api/auth/olvido", async (req, res) => {
  const origin = (process.env.APP_ORIGIN || "").split(",")[0].trim() || "https://agente-ia.skynetgenesis.com";
  try { await auth.forgot(req.body?.email, origin, (to, sub, txt) => ch.sendEmail(to, sub, txt, { sistema: true })); } catch (e) { console.error("olvido", e.message); }
  res.json({ ok: true, msg: "Si el correo está registrado, le enviamos un enlace para cambiar la contraseña. Revise también la carpeta de spam." });
});
app.post("/api/auth/reset", async (req, res) => {
  const r = await auth.resetPassword(req.body?.token, req.body?.password);
  if (r.error) return res.status(400).json(r); res.json(r);
});
// Registro propio de una empresa desde la página de ingreso o la demostración: 15 días de prueba gratis, sin tarjeta.
// La cuenta queda con una clave al azar y el enlace para crear la contraseña llega al correo (así se comprueba que el correo es suyo).
const REG_PLANES = ["whatsapp", "basico", "pro", "empresarial"];
const REG_SECTORES = ["Salud / IPS", "Odontología", "Colegio / educación", "Instituto técnico / cursos", "Tienda / almacén", "Comercio / ferretería", "Concesionario / vehículos", "Inmobiliaria", "Restaurante", "Taller / servicios técnicos", ""];
const regHits = new Map();
app.post("/api/public/registro", async (req, res) => {
  const b = req.body || {};
  if (b.web) return res.json({ ok: true }); // casilla oculta: la llenan solo los robots
  const now = Date.now(), k = req.ip, h = (regHits.get(k) || []).filter((t) => now - t < 3600e3);
  if (h.length >= 3) return res.status(429).json({ error: "Ya se crearon varias cuentas desde esta conexión. Intente más tarde o escríbanos por WhatsApp (304 437 5758)." });
  const txt = (v, n) => String(v || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
  const empresa = txt(b.empresa, 120), nombre = txt(b.nombre, 80), ciudad = txt(b.ciudad, 60), celular = String(b.celular || "").replace(/[^\d+]/g, "").slice(0, 15);
  const correo = String(b.correo || "").trim().toLowerCase().slice(0, 120), plan = REG_PLANES.includes(b.plan) ? b.plan : "pro", sector = REG_SECTORES.includes(b.sector) ? b.sector : "";
  if (empresa.length < 2 || nombre.length < 3) return res.status(400).json({ error: "Escriba el nombre de la empresa y su nombre completo." });
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(correo)) return res.status(400).json({ error: "Escriba un correo válido: allí le llega el enlace para crear la contraseña." });
  if (celular.replace(/\D/g, "").length < 10) return res.status(400).json({ error: "Escriba un celular válido (10 dígitos)." });
  if (b.acepto !== true) return res.status(400).json({ error: "Para crear la cuenta debe aceptar las condiciones y el tratamiento de datos." });
  try {
    h.push(now); regHits.set(k, h); if (regHits.size > 5000) regHits.clear(); // cada intento cuenta (también los rechazados)
    const dia = "regdia:" + cobro.HOY(); const n = Number(await db.kvGet(dia)) || 0;
    if (n >= 100) { if (n === 100) { await db.kvSet(dia, n + 1); ch.sendEmail(auth.DUENO_CORREO, "Agente-IA · se llenó el cupo diario de registros", "Hoy se crearon 100 cuentas nuevas en Agente-IA y el registro quedó cerrado hasta mañana. Revise Mis clientes por si hay registros falsos.", { sistema: true }).catch(() => {}); } return res.status(429).json({ error: "Hoy se alcanzó el máximo de cuentas nuevas. Escríbanos por WhatsApp (304 437 5758) y la creamos de inmediato." }); }
    if ((await db.pool.query("SELECT 1 FROM auth_users WHERE lower(email)=$1", [correo])).rows[0]) return res.status(409).json({ error: "Ese correo ya tiene una cuenta de Agente-IA. Ingrese con él o use «¿Olvidó su contraseña?»." });
    if ((await db.pool.query("SELECT 1 FROM bloqueos WHERE email=$1", [correo])).rows[0]) return res.status(403).json({ error: "Ese correo no puede crear cuentas. Escríbanos por WhatsApp (304 437 5758)." });
    // La prueba gratis es una sola por empresa: el mismo celular, o el mismo nombre de empresa en la misma ciudad, no vuelven a tener prueba
    const cel10 = celular.replace(/\D/g, "").slice(-10), nomK = empresa.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
    const ya = (await db.listCol("tenants")).some((t) => (t.data.contacto && String(t.data.contacto.celular || "").replace(/\D/g, "").slice(-10) === cel10) || (String(t.data.name || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "") === nomK && String(t.data.city || "").toLowerCase().normalize("NFD").replace(/[^a-z]/g, "") === ciudad.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")));
    if (ya) return res.status(409).json({ error: "Esta empresa (o este celular) ya tuvo su prueba gratis. Para seguir usando Agente-IA escríbanos por WhatsApp (304 437 5758) y le ayudamos." });
    await db.kvSet(dia, n + 1);
    const rnd = () => crypto.randomBytes(9).toString("base64url").replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
    const tid = "t" + rnd(), uid = "u" + rnd();
    await db.setDoc("tenants/" + tid, { name: empresa, plan, status: "activo", trialUntil: cobro.addD(cobro.HOY(), 14), sector, city: ciudad, razon: empresa, feMail: correo, contacto: { nombre, correo, celular }, origen: "registro", createdAt: now });
    await db.setDoc(`tenants/${tid}/config/main`, { company: empresa, sector, city: ciudad, tplPending: true, biz: { digest: { on: true, to: correo } } });
    await auth.upsertUser({ id: uid, email: correo, password: crypto.randomBytes(18).toString("base64url"), tid, role: "admin", staff: false, active: true });
    await db.pool.query("UPDATE auth_users SET pass_set=false WHERE id=$1", [uid]);
    await db.setDoc(`tenants/${tid}/users/${uid}`, { name: nombre, email: correo, role: "admin", active: true, createdAt: now });
    const origin = (process.env.APP_ORIGIN || "").split(",")[0].trim() || "https://comercial.skynetgenesis.com";
    const row = (await db.pool.query("SELECT id, email, active, tenant_id, role, staff FROM auth_users WHERE id=$1", [uid])).rows[0];
    let correoOk = true; try { await auth.enviarEnlace(row, origin, (to, sub, t) => ch.sendEmail(to, sub, t, { sistema: true }), "registro"); } catch (e) { correoOk = false; console.error("registro correo", e.message); }
    ch.sendEmail(auth.DUENO_CORREO, `Agente-IA · nueva empresa en prueba: ${empresa}`, `Se registró una empresa nueva en Agente-IA (15 días de prueba).\n\nEmpresa: ${empresa}\nPlan elegido: ${plan}\nSector: ${sector || "otro"}\nCiudad: ${ciudad || "—"}\nAdministrador: ${nombre}\nCorreo: ${correo}\nCelular: ${celular}\n\nLa ve en Mis clientes.`, { sistema: true }).catch(() => {});
    await db.setDoc("bitacora/" + now.toString(36) + rnd().slice(0, 4), { at: now, by: "registro", accion: "registro de empresa", tid, empresa, correo, ip: req.ip });
    res.json({ ok: true, correo, correoOk });
  } catch (e) { console.error("registro", e.message); res.status(500).json({ error: /duplicate|unique/i.test(e.message) ? "Ese correo ya tiene una cuenta de Agente-IA." : "No se pudo crear la cuenta. Intente de nuevo o escríbanos por WhatsApp (304 437 5758)." }); }
});
bold.routes(app); // aviso del sistema central de pagos (sin sesión; se confirma con el verificador)
app.use("/api", auth.middleware);
app.get("/api/auth/me", (req, res) => res.json({ user: req.user }));
require("./whatsapp").apiRoutes(app); // Conectar WhatsApp (administrador de la empresa)
require("./meta").apiRoutes(app); // Conectar con Facebook / Instagram (administrador de la empresa)
// Estado de cierre en memoria por 60 s (las consultas frecuentes de la app no despiertan la base de datos)
const cierreMem = new Map();
async function cerradaCache(tid) {
  const c = cierreMem.get(tid), ver = db.mem.doc.get("tenants/" + tid);
  if (c && Date.now() - c.at < 60000 && c.ver === ver) return c.v;
  const t = await db.getDoc("tenants/" + tid); const v = t.exists && cobro.cerrada(t.data);
  cierreMem.set(tid, { v, at: Date.now(), ver: db.mem.doc.get("tenants/" + tid) }); if (cierreMem.size > 5000) cierreMem.clear();
  return v;
}
const PAGO_OK = /^(tenants\/[^/]+|tenants|platform\/settings|boldpagos|billing|staff|tenants\/[^/]+\/(config\/main|config\/logo|config\/connections|users|sedes)|tenants\/[^/]+\/usage\/[\w-]+)$/;
// Regla de cobro: el día 10 sin pago (o al terminar la prueba) la empresa queda cerrada; no puede registrar ni cambiar nada (la app muestra la pantalla de cierre)
app.use("/api", async (req, res, next) => {
  try {
    const u = req.user; if (!u || u.staff || !u.tid || req.path === "/auth/me" || req.path === "/auth/password" || req.path.startsWith("/bold/") || req.path.startsWith("/plan/") || req.path === "/mis-datos") return next(); // cerrada: puede cambiar de plan antes de pagar y descargar sus datos
    // Cerrada: solo puede ver su pantalla de pago (datos de la empresa y sus recibos), no trabajar ni descargar
    if (req.method === "GET" && (/^\/(doc|col)$/.test(req.path) && PAGO_OK.test(String(req.query.path || "")))) return next();
    // Sincronización en lote: si está cerrada, el servidor solo responde las rutas de la pantalla de pago
    if (req.method === "POST" && req.path === "/sync") { req.soloPago = await cerradaCache(u.tid) ? PAGO_OK : null; return next(); }
    // Cerrada: igual puede escribir a soporte (por ejemplo, pedir cambio de plan antes de pagar)
    if (req.method === "PUT" && req.path === "/doc" && /^tickets\/[\w-]+$/.test(String(req.body?.path || ""))) return next();
    if (await cerradaCache(u.tid)) return res.status(402).json({ error: cobro.MSG, code: "cerrada" });
  } catch (e) { console.error("revisión de cierre", e.message); return res.status(503).json({ error: "No se pudo revisar el estado de la empresa. Intente de nuevo." }); }
  next();
});
// Descarga de los datos de la empresa (prospectos y clientes, también los archivados), aunque el acceso esté cerrado por pago.
// Solo el administrador; archivo para Excel en español (punto y coma y BOM).
app.get("/api/mis-datos", async (req, res) => {
  const u = req.user; if (!u || u.staff || !u.tid || u.role !== "admin" || u.demo) return res.status(403).json({ error: "Solo el administrador de la empresa descarga los datos." });
  const q = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""').replace(/[\r\n]+/g, " ") + '"';
  const f = (ms) => ms ? new Date(ms).toLocaleString("es-CO", { timeZone: "America/Bogota" }) : "";
  const filas = [["Nombre", "Celular", "Correo", "Canal", "Interés", "Etapa", "Valor", "Creado", "Última actividad", "Archivado", "Mensajes"]];
  for (const [col, arch] of [["leads", "No"], ["archive", "Sí"]]) for (const x of await db.listCol(`tenants/${u.tid}/${col}`)) { const l = x.data || {};
    filas.push([l.name, l.phone, l.email, l.channel, l.interest, l.stage, l.value || "", f(l.createdAt), f(l.updatedAt), arch, (l.messages || []).length]); }
  const txt = "\ufeff" + filas.map((r) => r.map(q).join(";")).join("\r\n") + "\r\n\r\n" + q("Generado con Agente-IA de SkyNet Genesis · contacto@skynetgenesis.com · WhatsApp 304 437 5758") + "\r\n";
  res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", 'attachment; filename="agente-ia-mis-datos.csv"'); res.send(txt);
});
app.post("/api/auth/password", async (req, res) => {
  if (req.user.demo || req.user.tid === auth.DEMO_TID) return res.status(403).json({ error: "En la demostración no se cambia la contraseña." });
  const { current, password } = req.body || {};
  const r = await db.pool.query("SELECT email FROM auth_users WHERE id=$1", [req.user.id]);
  if (!r.rows[0] || !((await auth.login(r.rows[0].email, current)) || {}).token) return res.status(400).json({ error: "La contraseña actual no es correcta." });
  if (!password || String(password).length < 8) return res.status(400).json({ error: "La nueva contraseña debe tener al menos 8 caracteres." });
  await auth.upsertUser({ id: req.user.id, password }); res.json({ ok: true });
});
// Crear o editar el acceso de un usuario (administrador de la empresa o proveedor)
app.post("/api/auth/users", async (req, res) => {
  const u = req.user, b = req.body || {};
  const tid = u.staff ? b.tid : u.tid;
  if (!u.staff && u.role !== "admin") return res.status(403).json({ error: "Solo el administrador crea usuarios." });
  if (!u.staff && u.tid === auth.DEMO_TID) return res.status(403).json({ error: "En la demostración no se crean usuarios con acceso." });
  if (!tid || !b.id || !["admin", "supervisor", "asesor"].includes(b.role)) return res.status(400).json({ error: "Datos incompletos." });
  // Identificadores reservados (usuario interno del motor, demostración, Superadministrador) no se pueden crear
  if (!/^u[A-Za-z0-9_-]{2,40}$/.test(String(b.id)) || /^u-demo/.test(String(b.id))) return res.status(400).json({ error: "Identificador de usuario no válido." });
  if (b.password && String(b.password).length < 8) return res.status(400).json({ error: "La contraseña debe tener al menos 8 caracteres." });
  if (!u.staff && b.id === u.id) return res.status(403).json({ error: "Su propia contraseña y su correo se cambian en «Cambiar contraseña», con la contraseña actual." });
  // Usuarios ilimitados en todos los planes (directiva de SkyNet Genesis, 18 nov 2026)
  const exists = await db.getDoc(`tenants/${tid}/users/${b.id}`);
  // El administrador no cambia el correo ni la contraseña de OTRO administrador (cada uno cambia la suya con la actual)
  if (!u.staff && exists.exists && exists.data.role === "admin" && (b.password || (b.email && b.email !== exists.data.email))) return res.status(403).json({ error: "El correo y la contraseña de otro administrador solo los cambia él mismo (o SkyNet Genesis)." });
  const ex = await db.pool.query("SELECT tenant_id FROM auth_users WHERE id=$1", [b.id]);
  if (ex.rows[0] && ex.rows[0].tenant_id !== tid) return res.status(403).json({ error: "No permitido." });
  if (b.email && (await db.pool.query("SELECT 1 FROM bloqueos WHERE email=$1", [String(b.email).trim().toLowerCase()])).rows[0]) return res.status(403).json({ error: "Ese correo está bloqueado por SkyNet Genesis. Escríbanos por WhatsApp (304 437 5758)." });
  // Sin contraseña: la cuenta se crea con una clave al azar que nadie conoce y se envía el enlace para que la persona cree la suya
  // (las cuentas del dueño lo reciben en rikardolondono@gmail.com)
  let sinClave = false;
  if (b.email && !b.password && !ex.rows[0]) { sinClave = true; b.password = crypto.randomBytes(18).toString("base64url"); }
  try {
    if (b.email) await auth.upsertUser({ id: b.id, email: b.email, password: b.password, tid, role: b.role, staff: false, active: b.active !== false });
    let enlace = "";
    if (sinClave) {
      await db.pool.query("UPDATE auth_users SET pass_set=false WHERE id=$1", [b.id]);
      const row = (await db.pool.query("SELECT id, email, active, tenant_id, role, staff FROM auth_users WHERE id=$1", [b.id])).rows[0];
      const origin = (process.env.APP_ORIGIN || "").split(",")[0].trim() || "https://comercial.skynetgenesis.com";
      try { const x = await auth.enviarEnlace(row, origin, (to, sub, txt) => ch.sendEmail(to, sub, txt, { sistema: true }), "invitacion"); enlace = x.dueno ? "rikardolondono@gmail.com" : row.email; } catch (e) { enlace = "error: " + e.message; }
    }
    const doc = { name: b.name, email: b.email || "", role: b.role, active: b.active !== false, createdAt: b.createdAt || Date.now(), ...(b.sede !== undefined ? { sede: b.sede } : {}), ...(b.goal !== undefined ? { goal: b.goal } : {}) };
    await docs.guardedWrite({ ...u, tid, staff: true }, `tenants/${tid}/users/${b.id}`, doc);
    res.json({ ok: true, access: !!b.email, enlace });
  } catch (e) { res.status(400).json({ error: /duplicate|unique/i.test(e.message) ? "Ese correo ya tiene una cuenta." : e.message }); }
});


// 🔐 Cuentas y accesos (solo el Superadministrador). Las contraseñas están cifradas: nadie puede verlas (Ley 1581 de 2012).
// Se ve quién tiene acceso, si ya creó su contraseña y su último ingreso; se puede enviar el enlace de contraseña y bloquear con motivo.
app.get("/api/sa/cuentas", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  const rows = (await db.pool.query("SELECT id, email, tenant_id, role, staff, active, created_at, last_login, pass_set FROM auth_users ORDER BY tenant_id NULLS FIRST, email")).rows;
  const bl = new Map((await db.pool.query("SELECT email, motivo, at FROM bloqueos")).rows.map((x) => [x.email, x]));
  const tn = new Map((await db.listCol("tenants")).map((x) => [x.id, x.data]));
  const nombres = new Map();
  for (const tid of new Set(rows.map((r) => r.tenant_id).filter(Boolean))) for (const u of await db.listCol(`tenants/${tid}/users`)) nombres.set(u.id, u.data.name);
  for (const s of await db.listCol("staff")) nombres.set(s.id, s.data.name);
  res.json({ cuentas: rows.map((r) => { const t = tn.get(r.tenant_id) || {}; const b = bl.get(String(r.email).toLowerCase());
    return { id: r.id, email: r.email, nombre: nombres.get(r.id) || "", empresa: r.staff ? "SkyNet Genesis" : t.name || r.tenant_id || "", tid: r.tenant_id, perfil: r.staff ? "Superadministrador" : r.role,
      activo: r.active && !b, clave: r.pass_set !== false, creado: Number(r.created_at) || null, ultimo: Number(r.last_login) || null, bloqueo: b ? { motivo: b.motivo, at: Number(b.at) } : null,
      dueno: auth.esDueno(r), demo: r.tenant_id === auth.DEMO_TID, interna: !!t.interna }; }) });
});
app.post("/api/sa/cuentas/enlace", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  const r = (await db.pool.query("SELECT id, email, active, tenant_id, role, staff FROM auth_users WHERE id=$1", [String(req.body?.id || "")])).rows[0];
  if (!r) return res.status(404).json({ error: "No existe esa cuenta." });
  if (r.tenant_id === auth.DEMO_TID) return res.status(400).json({ error: "Las cuentas de la demostración no usan enlace." });
  if (!r.active) return res.status(400).json({ error: "La cuenta está desactivada o bloqueada. Desbloquéela primero." });
  const origin = (process.env.APP_ORIGIN || "").split(",")[0].trim() || "https://agente-ia.skynetgenesis.com";
  try { const x = await auth.enviarEnlace(r, origin, (to, sub, txt) => ch.sendEmail(to, sub, txt, { sistema: true }), "sa");
    await db.setDoc("bitacora/" + Date.now().toString(36), { at: Date.now(), by: req.user.id, accion: "enviar enlace de contraseña", cuenta: r.email });
    res.json({ ok: true, msg: x.dueno ? "Enlace enviado a rikardolondono@gmail.com (cuenta del dueño)." : "Enlace enviado a " + r.email + "." }); }
  catch (e) { res.status(503).json({ error: "No se pudo enviar el correo: " + e.message }); }
});
app.post("/api/sa/cuentas/bloquear", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  const id = String(req.body?.id || ""), bloquear = req.body?.bloquear !== false, motivo = String(req.body?.motivo || "").trim().slice(0, 300);
  const r = (await db.pool.query("SELECT id, email, staff, tenant_id FROM auth_users WHERE id=$1", [id])).rows[0];
  if (!r) return res.status(404).json({ error: "No existe esa cuenta." });
  if (r.staff) return res.status(400).json({ error: "La cuenta del Superadministrador no se bloquea desde aquí." });
  if (r.tenant_id === auth.DEMO_TID) return res.status(400).json({ error: "Las cuentas de la demostración no se bloquean." });
  const em = String(r.email).toLowerCase();
  if (bloquear) {
    if (!motivo) return res.status(400).json({ error: "Escriba el motivo del bloqueo." });
    await db.pool.query("INSERT INTO bloqueos(email, motivo, por, at) VALUES($1,$2,$3,$4) ON CONFLICT (email) DO UPDATE SET motivo=$2, por=$3, at=$4", [em, motivo, req.user.id, Date.now()]);
    await db.pool.query("UPDATE auth_users SET active=false WHERE id=$1", [id]);
  } else {
    await db.pool.query("DELETE FROM bloqueos WHERE email=$1", [em]);
    const ud = r.tenant_id ? await db.getDoc(`tenants/${r.tenant_id}/users/${id}`) : null;
    await db.pool.query("UPDATE auth_users SET active=$2 WHERE id=$1", [id, !ud || !ud.exists || ud.data.active !== false]);
  }
  auth.forget(id);
  await db.setDoc("bitacora/" + Date.now().toString(36), { at: Date.now(), by: req.user.id, accion: bloquear ? "bloquear cuenta" : "desbloquear cuenta", cuenta: r.email, motivo });
  res.json({ ok: true });
});
// Empresas propias del dueño (POLIANDES, Clínica Reina Elizabeth, Anglocolombiano, SkyNet Genesis): «Hacer interna» = activa siempre, sin prueba ni cobros.
// Es la única excepción a «no regalar» (directiva 30 oct 2026). Solo el Superadministrador, con motivo y bitácora.
app.post("/api/sa/interna", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  const tid = String(req.body?.tid || ""), on = req.body?.interna !== false, motivo = String(req.body?.motivo || "").trim().slice(0, 300);
  if (!db.validPath("tenants/" + tid, true) || tid === auth.DEMO_TID) return res.status(400).json({ error: "Empresa no válida." });
  if (!motivo) return res.status(400).json({ error: "Escriba el motivo (por ejemplo: empresa propia de Ricardo Londoño)." });
  const t = await db.getDoc("tenants/" + tid); if (!t.exists) return res.status(404).json({ error: "Empresa no encontrada." });
  await db.patchDoc("tenants/" + tid, on ? { interna: true, internaMotivo: motivo, internaAt: Date.now() } : { interna: false, internaMotivo: motivo, internaAt: Date.now() });
  await db.setDoc("bitacora/" + Date.now().toString(36), { at: Date.now(), by: req.user.id, accion: on ? "hacer interna" : "quitar interna", tid, empresa: t.data.name, motivo });
  res.json({ ok: true });
});

// Borrar una empresa de PRUEBA (las que se crean para la Prueba Ácida). Solo el Superadministrador, escribiendo el nombre exacto.
// Nunca borra la demostración, una empresa interna, ni una empresa que haya pagado algo (esas son clientes reales).
app.post("/api/sa/borrar-empresa", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  const tid = String(req.body?.tid || ""), nombre = String(req.body?.nombre || "").trim();
  if (!db.validPath("tenants/" + tid, true) || tid === auth.DEMO_TID) return res.status(400).json({ error: "Esa empresa no se puede borrar." });
  const t = await db.getDoc("tenants/" + tid); if (!t.exists) return res.status(404).json({ error: "Empresa no encontrada." });
  if (t.data.demo || t.data.interna) return res.status(400).json({ error: "La demostración y las empresas internas no se borran." });
  const pagos = (await db.listCol("boldpagos")).filter((x) => x.data && x.data.tid === tid && !x.data.prueba);
  if (t.data.paidOnce || pagos.length) return res.status(400).json({ error: "Esta empresa ya pagó: es un cliente real y no se borra desde aquí." });
  if (nombre !== String(t.data.name || "").trim()) return res.status(400).json({ error: "Escriba el nombre de la empresa exactamente como aparece." });
  const users = (await db.pool.query("SELECT id, email FROM auth_users WHERE tenant_id=$1", [tid])).rows;
  const docsBorrados = (await db.pool.query("DELETE FROM docs WHERE path LIKE $1 RETURNING path", ["tenants/" + tid + "/%"])).rowCount + 1;
  await db.delDoc("tenants/" + tid); // así las pantallas abiertas la quitan de la lista sin recargar
  for (const x of await db.listCol("billing")) if (x.data && x.data.tid === tid) await db.delDoc("billing/" + x.id);
  for (const x of await db.listCol("tickets")) if (x.data && x.data.tid === tid) await db.delDoc("tickets/" + x.id);
  await db.pool.query("DELETE FROM auth_users WHERE tenant_id=$1", [tid]);
  await db.pool.query("DELETE FROM secrets WHERE tenant_id=$1", [tid]).catch(() => {});
  await db.setDoc("bitacora/" + Date.now().toString(36), { at: Date.now(), by: req.user.id, accion: "borrar empresa de prueba", tid, empresa: t.data.name, usuarios: users.map((u) => u.email), documentos: docsBorrados });
  res.json({ ok: true, documentos: docsBorrados, usuarios: users.length });
});

// Pagos: solo con el Bold de SkyNet Genesis (ver server/bold.js). Sin llave, sin «Ya pagué», sin desbloqueo provisional.
bold.firmaRoute(app);
require("./plan").routes(app);
bold.corregirRoutes(app);
const mant = require("./mantenimiento");
// Generar ahora las mensualidades del mes en curso (las mismas reglas del día 1: no se factura a empresas en prueba ni pagadas por adelantado)
app.post("/api/mensualidades/generar", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  try { res.json({ n: await mant.genMonth(Date.now(), true) }); } catch (e) { res.status(500).json({ error: e.message }); }
});
// Pagos de Bold que no cuadraron (quedan para el Superadministrador) y recibos
app.get("/api/bold/recibos", async (req, res) => {
  const u = req.user; const tid = u.staff ? String(req.query.tid || "") : u.tid;
  const all = (await db.listCol("boldpagos")).map((x) => x.data).filter((x) => (u.staff && !tid) || x.tid === tid).sort((a, b) => b.at - a.at).slice(0, 60);
  const rev = u.staff ? (await db.listCol("boldrevisar")).map((x) => ({ id: x.id, ...x.data })).filter((x) => x.estado === "pendiente") : [];
  res.json({ recibos: all, revisar: rev });
});
// Prospectos y cobros archivados (más de 6 meses sin actividad) en CSV, para el administrador
app.get("/api/archivo/:tid", async (req, res) => {
  const u = req.user, tid = req.params.tid;
  if (u.staff || !(u.tid === tid && ["admin", "supervisor"].includes(u.role))) return res.status(403).json({ error: "Solo el administrador o el supervisor de la empresa descargan sus datos." });
  const tipo = req.query.tipo === "cobros" ? "invarchive" : "archive";
  if (!db.validPath(`tenants/${tid}/${tipo}`, false)) return res.status(400).json({ error: "Ruta inválida" });
  const list = (await db.listCol(`tenants/${tid}/${tipo}`)).map((x) => x.data);
  const q = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
  const f = (ts) => (ts ? new Date(ts).toISOString().slice(0, 10) : "");
  const rows = tipo === "archive"
    ? [["nombre", "telefono", "correo", "canal", "interes", "etapa", "valor", "creado", "ultima_actividad", "archivado"], ...list.map((l) => [l.name, l.phone, l.email, l.channel, l.interest, l.stage, l.value, f(l.createdAt), f(l.updatedAt), f(l.archivedAt)])]
    : [["numero", "cliente", "concepto", "valor", "pagado", "vence", "archivado"], ...list.map((i) => [i.number, i.client, i.concept, i.amount, (i.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0), f(i.dueAt), f(i.archivedAt)])];
  res.json({ n: list.length, csv: "\ufeff" + rows.map((r) => r.map(q).join(",")).join("\n") + "\n\n\"Generado con Agente-IA de SkyNet Genesis · contacto@skynetgenesis.com · WhatsApp 304 437 5758\"\n" });
});
// Documentos (la app los usa igual que en la versión de prueba)
app.use("/api", docs.router());

// Módulo «Asesor con IA para su página web»: estado y «Leer la página ahora» (administrador de la empresa)
app.get("/api/asesor/estado", async (req, res) => {
  const u = req.user; const tid = u.staff ? String(req.query.tid || "") : u.tid;
  if (u.staff) return res.status(403).json({ error: "El Superadministrador no ve datos de trabajo de las empresas." });
  const d = await require("./asesor").guardado(tid);
  res.json({ leida: d ? d.at : null, pages: d ? d.pages : [], chars: d && d.text ? d.text.length : 0, tope: require("./asesor").TOPE_PAGINA });
});
app.post("/api/asesor/leer", async (req, res) => {
  const u = req.user; if (u.staff || !["admin", "supervisor"].includes(u.role)) return res.status(403).json({ error: "Solo el administrador o el supervisor." });
  if (u.tid === auth.DEMO_TID) return res.status(403).json({ error: "En la demostración no se lee la página." });
  const t = await db.getDoc("tenants/" + u.tid); if (!t.exists || !["pro", "empresarial"].includes(t.data.plan)) return res.status(403).json({ error: "El asesor con IA está disponible desde el plan Profesional." });
  const k = "asesorlim:" + u.tid + ":" + cobro.HOY(); const n = Number(await db.kvGet(k)) || 0; if (n >= 5) return res.status(429).json({ error: "Ya leyó la página 5 veces hoy. Intente mañana (también se relee sola cada lunes)." }); await db.kvSet(k, n + 1);
  try { res.json(await require("./asesor").leer(u.tid)); } catch (e) { res.status(500).json({ error: "No se pudo leer la página: " + e.message }); }
});

// IA para la app (Probar como cliente, sugerencias, análisis)
// Estado del módulo de IA: la empresa ve sus créditos; el Superadministrador ve el gasto de toda la plataforma
app.get("/api/ia/estado", async (req, res) => {
  const IA = require("./ia"); const u = req.user;
  const base = { on: IA.on(), packs: IA.PACKS, dias: IA.DIAS, planes: IA.PLANES_CON_IA };
  if (u.staff) { const usd = await IA.gastoPlataforma(), ui = await IA.gastoInternas(); return res.json({ ...base, plataforma: { usdMes: Number(usd.toFixed(4)), topeUSD: IA.topeMes(), internasUSD: Number(ui.toFixed(4)), topeInternasUSD: IA.topeInternas() } }); }
  const t = await db.getDoc("tenants/" + u.tid);
  res.json({ ...base, empresa: IA.estado(t.exists ? t.data : null), puede: IA.puedeComprar(t.exists ? t.data : null) || "" });
});
// IA libre desde la app: solo el Superadministrador (las empresas usan la IA únicamente con sus paquetes, en las respuestas de SofIA)
app.post("/api/ai", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "La inteligencia artificial de SofIA se compra por paquetes en Plan y consumo.", code: "sampling_disabled" });
  if (process.env.AI_ENABLED === "false" || !process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "La inteligencia artificial está desactivada.", code: "sampling_disabled" });
  const { input, json, tier } = req.body || {};
  try {
    if (json) { const data = await ai.askJSON(input, { tier: tier || "quick", tid: req.user.tid, maxTokens: 1200 }); return res.json({ data }); }
    const r = await ai.ask(input, { tier: tier || "quick", tid: req.user.tid, maxTokens: tier === "default" ? 1500 : 900 });
    res.json({ text: r.text, truncated: r.truncated });
  } catch (e) { res.status(e.code === "rate_limited" ? 429 : 503).json({ error: e.message, code: e.code || "upstream_error", text: e.text }); }
});

// Credenciales de canales (solo el proveedor). Nunca se devuelven a la app.
app.post("/api/secrets", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  const { tid, values } = req.body || {};
  if (!tid || typeof values !== "object") return res.status(400).json({ error: "Datos incompletos." });
  const allowed = ["page_id", "page_token", "ig_id"];
  for (const [k, v] of Object.entries(values)) if (allowed.includes(k) && v !== undefined) await db.setSecret(tid, k, String(v).trim());
  res.json({ ok: true, has: Object.keys(await db.getSecrets(tid)) });
});
app.get("/api/secrets/:tid", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  res.json({ has: Object.keys(await db.getSecrets(req.params.tid)) });
});
app.post("/api/secrets/:tid/apikey", async (req, res) => {
  if (!req.user.staff) return res.status(403).json({ error: "Solo el Superadministrador." });
  const key = "gc_" + crypto.randomBytes(24).toString("base64url");
  await db.setSecret(req.params.tid, "api_key", key); res.json({ key });
});
// Ejecutar ahora los envíos automáticos de una empresa (botones "Enviar ahora")
const runAt = new Map();
app.post("/api/engine/run", async (req, res) => {
  const tid = req.user.staff ? req.body?.tid : req.user.tid;
  if (!req.user.staff && (req.user.demo || !["admin", "supervisor"].includes(req.user.role))) return res.status(403).json({ error: "Solo el administrador o el supervisor." });
  if (!(process.env.SIMULACION_LOCAL === "1" && !process.env.RENDER) && Date.now() - (runAt.get(tid) || 0) < 60000) return res.json({ ok: true, espera: true });
  runAt.set(tid, Date.now()); if (runAt.size > 5000) runAt.clear();
  await engine.tick(tid, true); res.json({ ok: true });
});
app.use("/api", (_req, res) => res.status(404).json({ error: "No encontrado" }));

// La app también se puede servir desde aquí (además de GitHub Pages)
app.use(express.static(path.join(__dirname, "..", "docs"), { index: "index.html" }));

const PORT = process.env.PORT || 3000;
(async () => {
  await db.init(); await auth.bootstrap(); await auth.bootstrapDemo().catch((e) => console.error("demo", e.message)); require("./correo").conectar(); setInterval(() => { db.kvGet("inbound:ok").then((v) => { if (!v) require("./correo").conectar(); }).catch(() => {}); }, 30 * 60000).unref(); // reintenta hasta que Brevo acepte el subdominio
  app.listen(PORT, () => console.log("Agente-IA escuchando en", PORT));
  // Revisión interna cada 5 minutos mientras el servidor esté despierto (solo usa la base si hay algo pendiente)
  setInterval(() => engine.tick().catch((e) => console.error("tick", e.message)), 5 * 60000);
})().catch((e) => { console.error(e); process.exit(1); });

module.exports = app;

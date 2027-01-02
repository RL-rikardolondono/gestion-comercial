// «Cerebro externo»: para empresas que ya tienen su propia asesora con IA (POLIANDES → Dayana, en www.poliandes.com),
// SofIA no usa una base de conocimientos aparte: le pasa cada mensaje a esa asesora y responde con lo que ella diga.
// Así hay UNA sola base de conocimientos (la de Dayana, que se actualiza primero) y nunca dos versiones distintas.
// Configuración (solo personal de SkyNet Genesis), en tenants/{tid}/config/main:
//   cerebro: { tipo: "dayana", url: "https://skynetgenesis.com/dayana/chat.php", origen: "https://www.poliandes.com",
//              wa: "573013444422", web: "https://www.poliandes.com/" }
const BOT = require("./bot");

// Asesores propios de SkyNet Genesis que hacen de «cerebro» de Agente-IA (una sola base de conocimientos por empresa):
//   POLIANDES → Dayana · Reina Elizabeth IPS → Jeins · SkyNet Genesis → Ricardo L (todos en skynetgenesis.com).
// Otras empresas pueden tenerlo en su configuración (cerebro: { tipo, url, ... }); solo lo pone el personal de SkyNet Genesis.
const W = "https://www.poliandes.com/", AC = "https://academia-etdh.skynetgenesis.com/", RE = "https://www.reinaelizabeth.com/", SG = "https://skynetgenesis.com/";
const PERFILES = {
  dayana: {
    empresa: "POLIANDES", url: "https://skynetgenesis.com/dayana/chat.php", origen: "https://www.poliandes.com", web: W, wa: "573013444422", linea: "301 344 4422",
    botones: {
      matricula: ["Matrícula para beneficiarios de Becas 500", AC + "?matricula=poliandes"], portal: ["Portal del estudiante", AC + "?portal=poliandes"],
      campus: ["Campus virtual", "https://poliandes.com/campusvirtualpoliandes/my/"], aspirantes: ["Becas 500 y requisitos", W + "aspirantes.html"],
      oferta: ["Oferta académica", W + "oferta.html"], veterinaria: ["Técnico en Veterinaria", W + "veterinaria.html"], preescolar: ["Técnico en Preescolar", W + "preescolar.html"],
      administracion: ["Administración y Finanzas", W + "administracion-finanzas.html"], maquinaria: ["Maquinaria Pesada", W + "maquinaria-pesada.html"],
      biblicos: ["Estudios Bíblicos", W + "estudios-biblicos.html"], "dipl-neurodivergencia": ["Diplomado en Neurodivergencia", W + "diplomado-autismo.html"],
      "dipl-docencia": ["Diplomado en Docencia Universitaria", W + "diplomado-docencia.html"], "dipl-vih": ["Diplomado en VIH", W + "diplomado-vih.html"],
      salud: ["Cursos para profesionales de la salud", W + "profesionales-salud.html"], "documentos-matricula": ["Documentos de matrícula", W + "carpeta-matricula.html"],
      calendario: ["Calendario académico", W + "calendario.html"], estudiantes: ["Servicios para estudiantes", W + "estudiantes.html"], tramites: ["Trámites y valores", W + "tramites.html"],
      documentos: ["Documentos y formatos", W + "documentos.html"], egresados: ["Egresados", W + "egresados.html"], empresas: ["Empresas y convenios", W + "empresas.html"],
      reintegro: ["Solicitar reintegro", "https://forms.gle/L93vJ8pvgagHiUfJ8"], noticias: ["Noticias", W + "noticias.html"],
    },
    pistas: [[/veterin/i, "Veterinaria"], [/preescolar|primera infancia/i, "Preescolar"], [/administra|finanz|contab/i, "Administración y Finanzas"],
      [/maquinaria|retroexcavadora|excavadora|operador/i, "Maquinaria Pesada"], [/b[ií]blic|teolog/i, "Estudios Bíblicos"], [/neurodiver|autismo/i, "Diplomado en Neurodivergencia"],
      [/docencia/i, "Diplomado en Docencia Universitaria"], [/vih/i, "Diplomado en VIH"], [/salud|enfermer|m[eé]dic/i, "Cursos para profesionales de la salud"]],
    opciones: ["Veterinaria", "Preescolar", "Administración y Finanzas", "Maquinaria Pesada", "Estudios Bíblicos", "Cursos para profesionales de la salud", "Otro / no sé"],
    otro: "Otro / no sé",
    preguntaOpcion: "¿Qué programa le interesa? Responda con el número:\n1. Técnico en Veterinaria\n2. Técnico en Preescolar\n3. Técnico en Administración y Finanzas\n4. Técnico en Maquinaria Pesada\n5. Técnico en Estudios Bíblicos\n6. Cursos para profesionales de la salud\n7. Otro / no estoy seguro",
    campos: ["nombre", "celular", "opcion", "bachiller"],
    quiere: /\b(inscrib|inscripci|matricul|postular|aplicar|solicitar (la )?beca|quiero (la )?beca|quiero (estudiar|entrar|empezar)|como (me )?(inscribo|entro|aplico)|reservar (un )?cupo)/i,
    accion: "inscribirlo", reanudar: "inscribirse", ley: "contactarlo sobre su inscripción",
    nombres: { "Veterinaria": "el Técnico en Veterinaria", "Preescolar": "el Técnico en Preescolar", "Administración y Finanzas": "el Técnico en Administración y Finanzas",
      "Maquinaria Pesada": "el Técnico en Maquinaria Pesada", "Estudios Bíblicos": "el Técnico en Estudios Bíblicos", "Cursos para profesionales de la salud": "los cursos para profesionales de la salud",
      "Diplomado en Neurodivergencia": "el Diplomado en Neurodivergencia", "Diplomado en Docencia Universitaria": "el Diplomado en Docencia Universitaria", "Diplomado en VIH": "el Diplomado en VIH" },
    prospecto: (ins, l, conv, ctx) => ({ conv, nombre: ins.nombre, celular: ins.celular, correo: l.email || "", interes: ins.opcion, acepto: true, web: "", contexto: `${ctx} · Bachiller: ${ins.bachiller}` }),
    final(ins, x) {
      const prog = this.nombres[ins.opcion] ? " para " + this.nombres[ins.opcion] : "";
      let t = `Listo, ${ins.nombre.split(" ")[0]}: su inscripción${prog} quedó registrada en POLIANDES. Una asesora le escribirá al ${ins.celular} desde la línea oficial 301 344 4422 para la entrevista de Becas 500 y los pasos de matrícula.`;
      if (/^no/i.test(ins.bachiller)) return t + " Como todavía no es bachiller, la asesora le explicará sus opciones.";
      return t + `\n\nMientras tanto, únase al grupo de inscripciones para recibir los avisos de la convocatoria: ${x.grupo || "https://chat.whatsapp.com/BCBhPReWjUO80nMd9Y4pwS"}`;
    },
  },
  jeins: {
    empresa: "Reina Elizabeth IPS", url: "https://skynetgenesis.com/jeins/chat.php", origen: "https://www.reinaelizabeth.com", web: RE, wa: "573128886611", linea: "312 888 6611",
    botones: {
      servicios: ["Nuestros servicios", RE + "#servicios"], autismo: ["Programa Autismo y Neurodivergencia", RE + "programa-autismo-y-neurodivergencia/"],
      "intervencion-temprana": ["Intervención Temprana", RE + "intervencion-temprana/"], "regulacion-sensorial": ["Regulación Sensorial", RE + "regulacion-sensorial/"],
      educacion: ["Educación y eventos académicos", RE + "educacion/"], noticias: ["Noticias", RE + "noticias/"], institucion: ["Nuestra institución", RE + "institucion/"],
      contacto: ["Contacto", RE + "#contacto"], "lab-mabel": ["Resultados Laboratorio Mabel Otero", "https://labmabelotero.com/"], "lab-synlab": ["Resultados Synlab", "https://synlab.es/descargar-resultados"],
      "rx-radiologos": ["Resultados Radiólogos Asociados", "https://portalpaciente.rras-radioimagenes.com/Identity/Account/Login"], "rx-imag": ["Resultados Imag", "https://resultados.imagcentroradiologico.com:8443/PortalDicom/login"],
    },
    pistas: [[/domicilio.*(m[eé]dic|consulta)|(m[eé]dic|consulta).*domicilio/i, "Medicina general a domicilio"], [/enfermer/i, "Enfermería a domicilio"], [/vacun/i, "Vacunación"],
      [/psic[oó]log/i, "Psicología"], [/autis|neurodiver|tea\b/i, "Autismo y neurodivergencia"], [/intervenci[oó]n temprana/i, "Intervención temprana"],
      [/terapia|fisioterap|ocupacional|conductual|sensorial/i, "Terapias (física, ocupacional, conductual, sensorial)"], [/curaci|procedimiento|herida/i, "Curaciones o procedimientos"],
      [/especialista|neur[oó]log|pediatr/i, "Consulta con especialista"], [/m[eé]dic[oa] general|medicina general/i, "Medicina general en la IPS"]],
    opciones: ["Medicina general en la IPS", "Medicina general a domicilio", "Enfermería a domicilio", "Vacunación", "Psicología", "Autismo y neurodivergencia", "Intervención temprana",
      "Terapias (física, ocupacional, conductual, sensorial)", "Curaciones o procedimientos", "Consulta con especialista", "Otro"],
    otro: "Otro",
    preguntaOpcion: "¿Qué servicio necesita? Responda con el número:\n1. Medicina general en la IPS\n2. Medicina general a domicilio\n3. Enfermería a domicilio\n4. Vacunación\n5. Psicología\n6. Autismo y neurodivergencia\n7. Intervención temprana\n8. Terapias (física, ocupacional, conductual, sensorial)\n9. Curaciones o procedimientos\n10. Consulta con especialista\n11. Otro",
    campos: ["nombre", "celular", "opcion"],
    quiere: /\b(cita|agendar|agenda(r)? (una )?(cita|consulta)|pedir (una )?(cita|consulta)|sacar (una )?cita|reservar|que me (atiendan|vean)|quiero (una )?(consulta|cita|vacuna))/i,
    accion: "pedir su cita", reanudar: "pedir una cita", ley: "contactarlo sobre su cita",
    prospecto: (ins, l, conv, ctx) => ({ conv, nombre: ins.nombre, celular: ins.celular, correo: l.email || "", interes: ins.opcion, acepto: true, web: "", contexto: ctx }),
    final: (ins) => `Listo, ${ins.nombre.split(" ")[0]}: su solicitud de cita${ins.opcion && ins.opcion !== "Otro" ? " (" + ins.opcion + ")" : ""} quedó registrada en Reina Elizabeth IPS. Le escribiremos al ${ins.celular} desde la línea 312 888 6611 para confirmar el día y la hora.`,
  },
  ricardo: {
    empresa: "SkyNet Genesis", url: "https://skynetgenesis.com/ricardo-l/chat.php", origen: "https://skynetgenesis.com", web: SG, wa: "573044375758", linea: "304 437 5758", texto: true,
    botones: {}, pistas: [], opciones: null, otro: "", libre: true,
    preguntaOpcion: "¿Qué aplicación o servicio le interesa? Escríbalo con sus palabras (por ejemplo: «software para mi colegio»).",
    campos: ["nombre", "correo", "empresa", "opcion"],
    quiere: /\b(quiero (comprar|contratar|adquirir|una cotizaci)|cotizaci[oó]n|que me (llamen|contacten|escriban)|hablar con (un )?(asesor|vendedor|persona))/i,
    accion: "pasar su solicitud a un asesor", reanudar: "que lo contacten", ley: "contactarlo sobre su solicitud",
    prospecto: (ins, l, conv) => ({ conv, nombre: ins.nombre, correo: ins.correo, empresa: ins.empresa, app: ins.opcion, acepto: true, web: "" }),
    final: (ins) => `Listo, ${ins.nombre.split(" ")[0]}: su solicitud quedó registrada en SkyNet Genesis. Un asesor le escribirá a ${ins.correo} con la propuesta para ${ins.empresa}. Si prefiere, también nos encuentra por WhatsApp en el 304 437 5758.`,
  },
};
// Empresas internas con su asesor fijo
const FIJOS = { tmvvjcz5p8snnf: "dayana", tmy16csnu0hv62: "jeins", tmy16ddmdswvu0: "ricardo" };
const URL_OK = /^(https:\/\/(www\.)?skynetgenesis\.com\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/;
function cfgOf(c, tid) {
  if (c && c.cerebro === false) return null;
  const propio = c && c.cerebro && typeof c.cerebro === "object" ? c.cerebro : null;
  const tipo = (propio && propio.tipo) || FIJOS[tid]; const base = PERFILES[tipo]; if (!base) return null;
  const x = { ...base, ...(propio || {}), tipo }; return URL_OK.test(x.url || "") ? x : null;
}
const adivinar = (x, textos) => { for (const t of textos) for (const [re, v] of x.pistas || []) if (re.test(t)) return v; return x.otro; };

function convDe(l) { return ("ag" + String(l.id || "").replace(/[^a-z0-9]/gi, "").toLowerCase()).slice(0, 24); }

// Historial en el formato de Dayana: solo cuentan las respuestas que ella misma firmó
function historial(l) {
  const out = [];
  for (const m of (l.messages || []).slice(-30)) {
    if (m.from === "cliente") out.push({ role: "user", content: String(m.text || "").slice(0, 600) });
    else if (m.from === "bot" && m.dsig && m.draw) out.push({ role: "assistant", content: m.draw, sig: m.dsig });
  }
  return out.slice(-12);
}

function traducir(texto, x) {
  const o = { botones: [], wa: null, datos: false, cita: "", demos: [] }; const B = (x && x.botones) || {};
  let t = String(texto || "");
  t = t.replace(/\[\[BOTON([^\]]*)\]\]/g, (m, a) => { const id = (a.match(/id=([\w-]+)/) || [])[1]; if (id && B[id]) o.botones.push(id); return ""; });
  t = t.replace(/\[\[CITA([^\]]*)\]\]/g, (m, a) => { o.cita = ((a.match(/servicio="([^"]*)"/) || [])[1] || "consulta").trim(); o.datos = true; return ""; });
  t = t.replace(/\[\[DEMO([^\]]*)\]\]/g, (m, a) => { const id = (a.match(/app=([\w-]+)/) || [])[1]; if (id) o.demos.push(id); return ""; });
  t = t.replace(/\[\[WHATSAPP([^\]]*)\]\]/g, () => { o.wa = true; return ""; });
  t = t.replace(/\[\[DATOS\]\]/g, () => { o.datos = true; return ""; });
  t = t.replace(/\[\[[^\]]*\]\]/g, "").replace(/\[\[[^\]]*$/, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const ids = [...new Set(o.botones)].slice(0, 3);
  const enl = ids.map((id) => `• ${B[id][0]}: ${B[id][1]}`).concat([...new Set(o.demos)].slice(0, 2).map((id) => `• Ver ${id.replace(/-/g, " ")}: ${SG}#app-${id}`));
  if (enl.length) t += "\n\n" + enl.join("\n");
  return { text: t, ...o, waNum: (x && x.wa) || "573013444422" };
}

// Celular + nombre en el mensaje del cliente («Ana María Pérez 3001234567»)
function datosDe(text, l) {
  const ex = BOT.extract(text || "");
  const sin = String(text || "").replace(/(\+?57)?[\s.-]*3(?:[\s.-]*\d){9}/g, " ").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ");
  let nombre = ex.name || "";
  if (!nombre && !/[?¿]/.test(sin)) {
    const w = sin.replace(/\b(me llamo|mi nombre es|soy|nombre|celular|cel|whatsapp|n[uú]mero|y|mi|es)\b/gi, " ").replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]/g, " ").split(/\s+/).filter((p) => p.length >= 2);
    const RARO = /^(hola|buenas?|buenos|dias|días|tardes|noches|quiero|info|informacion|información|gracias|favor|por|para|el|la|los|de|del|que|con|curso|programa|mas|más|ok|si|sí|no)$/i;
    if (w.length >= 1 && w.length <= 5 && !w.some((p) => RARO.test(p))) nombre = w.map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(" ");
  }
  return { phone: ex.phone || "", email: ex.email || "", name: nombre || l.name || "" };
}

async function post(x, accion, body) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(x.url + "?a=" + accion, { method: "POST", signal: ctl.signal,
      headers: { "Content-Type": x.texto ? "text/plain;charset=UTF-8" : "application/json", "X-Agente-Conv": String(body.conv || ""), "X-Agente-Llave": process.env.ASESORES_LLAVE || "", Origin: x.origen || "https://www.poliandes.com", Referer: (x.web || "https://www.poliandes.com/") + "?canal=agente-ia" },
      body: JSON.stringify(body) });
    return await r.json().catch(() => ({ ok: false }));
  } finally { clearTimeout(tm); }
}

// ---------- Toma de datos guiada por el chat (sin IA) ----------
// Nadie se va sin dejar sus datos: cada asesor tiene sus campos (POLIANDES: inscripción; Reina Elizabeth: cita; SkyNet Genesis: solicitud comercial).
// Los datos van al asesor (?a=prospecto) y de ahí a donde ya llegaban (AcademIA, agenda de la IPS, correo de ventas).
const NO_INTERESA = /\b(no (me )?interesa|no gracias|ya no|despues|después|luego le|lo voy a pensar|lo pienso)\b/i;
const esPregunta = (t) => /[?¿]/.test(t) || /^(cuanto|cuánto|como|cómo|que|qué|cual|cuál|donde|dónde|cuando|cuándo|hay|tienen|puedo)\b/i.test(String(t).trim());
const celularDe = (t) => { const m = String(t).replace(/[\s.()-]/g, "").match(/(?:\+?57)?(3\d{9})\b/); return m ? m[1] : ""; };
const correoDe = (t) => { const m = String(t).match(/[\w.+-]+@[\w-]+\.[\w.-]+/); return m ? m[0].toLowerCase() : ""; };
function nombreDe(t) {
  if (esPregunta(t)) return "";
  const RARO = /^(hola|buenas?|buenos|dias|días|tardes|noches|quiero|info|informacion|información|gracias|favor|por|para|el|la|los|de|del|que|con|curso|programa|mas|más|ok|si|sí|no|inscribir|inscribirme|beca|becas|estudiar|veterinaria|preescolar|cita|consulta)$/i;
  const w = String(t).replace(/\b(me llamo|mi nombre es|mi nombre|soy|nombre|completo)\b/gi, " ").replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]/g, " ").split(/\s+/).filter((p) => p.length >= 2);
  if (w.length < 2 || w.length > 5 || w.some((p) => RARO.test(p))) return "";
  return w.map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(" ");
}
function opcionDe(x, t) {
  if (x.libre) return !esPregunta(t) && String(t).trim().length >= 3 ? String(t).trim().slice(0, 80) : "";
  const n = String(t).trim().match(/^(\d{1,2})\b/); if (n && x.opciones[Number(n[1]) - 1]) return x.opciones[Number(n[1]) - 1];
  for (const [re, v] of x.pistas) if (re.test(t)) return v;
  if (/otro|no s[eé]|ninguno/i.test(t)) return x.otro;
  return "";
}
const programaDe = (t) => opcionDe(PERFILES.dayana, t);
function pregunta(x, k) {
  return { nombre: "¿Cuál es su nombre completo?", celular: "Gracias. ¿Cuál es su número de celular (WhatsApp)?", correo: "Gracias. ¿A qué correo le escribimos?",
    empresa: "¿Cuál es el nombre de su empresa o institución?", opcion: x.preguntaOpcion,
    bachiller: "Última pregunta: ¿ya es bachiller (tiene diploma o acta de grado 11)? Responda SÍ o NO." }[k];
}
const ley = (x) => `\n\nAl enviarme sus datos autoriza a ${x.empresa} a tratarlos para ${x.ley} (Ley 1581 de 2012).`;
function siguiente(x, ins) { for (const k of x.campos) if (!ins[k]) return k; return null; }
function iniciarInscripcion(x, st, l, textosCliente, pista) {
  const ins = { at: Date.now() }; for (const k of x.campos) ins[k] = "";
  if (l.name && nombreDe(l.name)) ins.nombre = l.name; if (l.phone && celularDe(l.phone)) ins.celular = celularDe(l.phone); if (l.email && correoDe(l.email)) ins.correo = l.email;
  if (!x.libre) { const g = (pista && opcionDe(x, pista)) || adivinar(x, textosCliente); if (g && g !== x.otro) ins.opcion = g; }
  st.insc = ins; const k = siguiente(x, ins); ins.paso = k;
  const n = x.campos.filter((c) => !ins[c]).length;
  const intro = `Para ${x.accion} ahora mismo necesito ${n === 1 ? "un dato" : n + " datos"}.`;
  return k === "nombre" ? intro + " Primero: ¿cuál es su nombre completo?" + ley(x) : intro + ley(x) + "\n\n" + pregunta(x, k).replace(/^Gracias\. /, "");
}
async function terminarInscripcion(x, l, st, r) {
  const ins = st.insc; const textos = (l.messages || []).filter((m) => m.from === "cliente").map((m) => String(m.text || ""));
  const ctx = (`[${l.channel || "redes"}] Datos tomados por el chat de Agente-IA · ` + textos.slice(-4).join(" / ")).slice(0, 280);
  const p = await post(x, "prospecto", x.prospecto(ins, l, convDe(l), ctx)).catch(() => ({ ok: false }));
  st.insc = null; st.inscrito = { at: Date.now(), ok: !!(p && p.ok), opcion: ins.opcion };
  r.name = ins.nombre; if (ins.celular) r.phone = ins.celular; if (ins.correo) r.email = ins.correo; if (ins.opcion && ins.opcion !== x.otro) r.interest = ins.opcion; r.stage = "propuesta"; r.score = 85;
  if (!(p && p.ok)) { console.error("cerebro toma de datos", x.tipo, p && p.error); r.handoff = true; }
  return x.final(ins, x) + "\n\n¿Tiene alguna otra pregunta?";
}
// Respuesta a un paso; null si el mensaje no es la respuesta (es una pregunta u otra cosa); false si el dato está mal escrito
function pasoInscripcion(x, ins, txt) {
  const k = ins.paso;
  if (k === "nombre") {
    const cel = celularDe(txt), em = correoDe(txt);
    if (cel && "celular" in ins && !ins.celular) ins.celular = cel; if (em && "correo" in ins && !ins.correo) ins.correo = em;
    const n = nombreDe(txt.replace(/(\+?57)?[\s.-]*3(?:[\s.-]*\d){9}/g, " ").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ")); if (n) { ins.nombre = n; return true; }
    return cel || em ? true : null;
  }
  if (k === "celular") { const c = celularDe(txt); if (c) { ins.celular = c; return true; } return /\d{6,}/.test(txt.replace(/\D/g, "")) ? false : null; }
  if (k === "correo") { const e = correoDe(txt); if (e) { ins.correo = e; return true; } return /@/.test(txt) ? false : null; }
  if (k === "empresa") { if (!esPregunta(txt) && txt.trim().length >= 2) { ins.empresa = txt.trim().slice(0, 80); return true; } return null; }
  if (k === "opcion") { const p = opcionDe(x, txt); if (p) { ins.opcion = p; return true; } return null; }
  if (k === "bachiller") { if (/^\s*(s[ií]|claro|ya|ya soy|si soy|sí soy|bachiller)\b/i.test(txt)) { ins.bachiller = "sí"; return true; } if (/^\s*(no|todav[ií]a no|aun no|aún no|estoy en)/i.test(txt)) { ins.bachiller = "no"; return true; } return null; }
  return null;
}

// Devuelve lo mismo que BOT.reply (reply, handoff, name, phone, interest, stage, botState) más sig/draw para el historial
async function responder(ctx, l) {
  const x = cfgOf(ctx.config, ctx.tid); if (!x) return null;
  const st = { ...(l.bot || {}) };
  const ultimo = (l.messages || []).filter((m) => m.from === "cliente").slice(-1)[0];
  const txt = String((ultimo && ultimo.text) || "").trim();
  const textosCliente = (l.messages || []).filter((m) => m.from === "cliente").map((m) => String(m.text || "")).reverse();
  const r = { reply: "", handoff: false, botState: st, cerebro: true };
  if (st.insc && Date.now() - (st.insc.at || 0) > 48 * 3600e3) st.insc = null; // una inscripción a medias vence en 2 días
  let pendiente = ""; // pregunta de la inscripción que se repite después de responder una duda
  // 1) Inscripción en curso: cada respuesta llena un dato; si el cliente pregunta otra cosa, responde Dayana y se vuelve a pedir el dato
  if (st.insc) {
    const ins = st.insc;
    if (NO_INTERESA.test(txt) && !esPregunta(txt)) { st.insc = null; r.reply = `Entendido, sin problema. Si más adelante quiere ${x.reanudar}, escríbame y lo hacemos en un minuto.`; return r; }
    if (x.quiere.test(txt) && !esPregunta(txt) && !celularDe(txt) && !nombreDe(txt)) { ins.at = Date.now(); r.reply = "Perfecto, ya estoy tomando sus datos. " + pregunta(x, ins.paso).replace(/^Gracias\. /, ""); return r; }
    const ok = pasoInscripcion(x, ins, txt);
    if (ok === true) {
      ins.at = Date.now(); const k = siguiente(x, ins); ins.paso = k;
      if (!k) { r.reply = await terminarInscripcion(x, l, st, r); return r; }
      r.reply = pregunta(x, k); if (ins.nombre) r.name = ins.nombre; if (ins.celular) r.phone = ins.celular; return r;
    }
    if (ok === false) { r.reply = ins.paso === "correo" ? "Ese correo no parece completo. Escríbalo así: nombre@ejemplo.com" : "Ese número no parece un celular de Colombia. Escríbalo con sus 10 dígitos, por ejemplo 3001234567."; return r; }
    pendiente = pregunta(x, ins.paso);
  }
  // 2) El cliente quiere inscribirse: se toma la inscripción de una vez, sin mandarlo a otro lado
  else if (x.quiere.test(txt) && !st.inscrito) { r.reply = iniciarInscripcion(x, st, l, textosCliente); r.stage = "calificado"; r.score = 70; return r; }
  // 3) Todo lo demás lo responde Dayana con su propia base de conocimientos
  let j;
  try { j = await post(x, "mensaje", { conv: convDe(l), msgs: historial(l) }); } catch (e) { j = { ok: false, error: e.message }; }
  if (!j || j.apagado || !j.texto) {
    console.error("cerebro", x.tipo, ctx.tid, j && (j.error || (j.apagado ? "apagado" : "sin texto")));
    if (!st.insc && !st.inscrito) { r.reply = "En este momento no tengo ese dato a la mano, pero no lo dejo sin respuesta: " + iniciarInscripcion(x, st, l, textosCliente); return r; }
    r.reply = "Disculpe, no pude revisar eso ahora; una persona del equipo le responderá." + (pendiente ? "\n\n" + pendiente : ""); r.handoff = true; return r;
  }
  const o = traducir(j.texto, x);
  r.reply = o.text || "¿Me lo repite, por favor?"; r.sig = j.sig || ""; r.draw = j.texto;
  // Dayana dice que se gestiona por WhatsApp o pide datos → aquí mismo se toma la inscripción
  r.reply = r.reply.replace(/[^.\n]*(se gestiona[n]? con el equipo por WhatsApp|por WhatsApp con el equipo)[^.\n]*\.?/gi, "").replace(/\n{3,}/g, "\n\n").trim();
  if (pendiente) r.reply += "\n\n" + pendiente;
  else if ((o.datos || o.wa) && !st.inscrito) r.reply += "\n\n" + iniciarInscripcion(x, st, l, textosCliente, o.cita);
  else if (o.wa && st.inscrito) r.reply += `\n\nSi prefiere, escriba a ${x.empresa} por WhatsApp: https://wa.me/${o.waNum}`;
  if (l.stage === "nuevo") r.stage = "contactado";
  return r;
}

module.exports = { cfgOf, responder, traducir, datosDe, historial, convDe, nombreDe, programaDe, celularDe, correoDe, PERFILES };

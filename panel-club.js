import {
  db,
  auth,
  googleProvider,
  collection,
  addDoc,
  onSnapshot,
  doc,
  getDoc,
  updateDoc,
  writeBatch,
  serverTimestamp,
  query,
  where,
  orderBy,
  signInWithPopup,
  onAuthStateChanged,
  signOut,
  esEmailAdmin
} from "./firebase-config.js";
import {
  esc,
  fechaTexto,
  fechaLarga,
  fechaCorta,
  hoyISO,
  formatoCLP,
  primerNombre,
  mostrarEstado,
  redimensionarImagen,
  prepararComprobante,
  dataUrlABlobUrl,
  textoAHtml,
  plantillaCorreo,
  llamarAppsScript
} from "./comun.js";

/* ============================================================
   ESTADO
   Este mismo panel lo usan el encargado y el admin (modo espejo):
   el admin ve exactamente lo mismo, solo que puede elegir cualquier club.
   ============================================================ */
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

let usuario = null;
let emailUsuario = "";
let esAdmin = false;
let clubes = [];
let clubId = params.get("club") || "";
let clubSuscrito = "";

let solicitudes = [];
let movimientos = [];
let espacios = [];
let solicitudesEspacio = [];
let mailings = [];

let unsubClubes = null;
let unsubEspacios = null;
let unsubsClub = [];

const club = () => clubes.find((c) => c.id === clubId) || null;
const miembros = () => solicitudes.filter((s) => s.estado === "aprobado").sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"));
const pendientes = () => solicitudes.filter((s) => s.estado === "pendiente");
// el admin que no es el encargado firma como administración (igual que el Apps Script)
const actuaComoAdmin = () => esAdmin && ((club() && club().encargadoEmail) || "").trim().toLowerCase() !== emailUsuario;

function porFechaDesc(a, b) {
  const fa = a.fecha && a.fecha.toMillis ? a.fecha.toMillis() : 0;
  const fb = b.fecha && b.fecha.toMillis ? b.fecha.toMillis() : 0;
  return fb - fa;
}

/* ============================================================
   PANTALLAS + LOGIN
   ============================================================ */
function mostrarPantalla(nombre) {
  ["login", "sin-clubes", "cargando", "panel"].forEach((p) => {
    $("pantalla-" + p).style.display = p === nombre ? "" : "none";
  });
}

$("btn-login-google").addEventListener("click", async () => {
  mostrarEstado($("estado-login"), "Abriendo Google…");
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    console.error(err);
    const mensajes = {
      "auth/unauthorized-domain": "Este dominio no está autorizado en Firebase (Authentication → Configuración → Dominios autorizados).",
      "auth/popup-blocked": "El navegador bloqueó la ventana de Google. Permite ventanas emergentes e intenta de nuevo.",
      "auth/popup-closed-by-user": "Cerraste la ventana de Google antes de terminar."
    };
    mostrarEstado($("estado-login"), mensajes[err.code] || "No se pudo entrar con Google.", "error");
  }
});
$("btn-logout").addEventListener("click", () => signOut(auth));
$("btn-salir-sin").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, (user) => {
  if (unsubClubes) unsubClubes();
  if (unsubEspacios) unsubEspacios();
  limpiarSuscripcionesClub();
  clubSuscrito = "";

  usuario = user;
  emailUsuario = user ? (user.email || "").toLowerCase() : "";
  esAdmin = !!user && esEmailAdmin(emailUsuario);

  if (!user) {
    mostrarPantalla("login");
    return;
  }
  mostrarPantalla("cargando");
  $("usuario-actual").textContent = user.displayName || user.email;

  const q = esAdmin
    ? query(collection(db, "clubes"), orderBy("nombre"))
    : query(collection(db, "clubes"), where("encargadoEmail", "==", emailUsuario));

  unsubClubes = onSnapshot(q, (snap) => {
    clubes = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"));
    if (clubes.length === 0) {
      $("sin-clubes-email").textContent = user.email;
      mostrarPantalla("sin-clubes");
      return;
    }
    if (!clubes.some((c) => c.id === clubId)) clubId = clubes[0].id;
    mostrarPantalla("panel");
    renderSelector();
    suscribirClub();
    renderTodo();
  }, (err) => {
    console.error(err);
    mostrarPantalla("panel");
    mostrarEstado($("estado-general"), "No se pudieron cargar los clubes: " + err.message, "error");
  });

  unsubEspacios = onSnapshot(collection(db, "espacios"), (snap) => {
    espacios = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"));
    renderEspacios();
  }, (err) => console.error("espacios:", err));
});

/* ============================================================
   SUSCRIPCIONES DEL CLUB ACTIVO
   ============================================================ */
function limpiarSuscripcionesClub() {
  unsubsClub.forEach((u) => u());
  unsubsClub = [];
}

function suscribirClub() {
  if (clubSuscrito === clubId) return;
  clubSuscrito = clubId;
  limpiarSuscripcionesClub();
  solicitudes = []; movimientos = []; solicitudesEspacio = []; mailings = [];
  datosCargadosPara = "";
  history.replaceState(null, "", "?club=" + encodeURIComponent(clubId));

  const id = clubId;
  const errorDe = (que) => (err) => {
    console.error(que, err);
    mostrarEstado($("estado-general"), `No se pudo cargar ${que}. Revisa las reglas de Firestore. (${err.code || err.message})`, "error");
  };

  unsubsClub.push(onSnapshot(
    query(collection(db, "solicitudes"), where("clubId", "==", id)),
    (snap) => {
      solicitudes = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((s) => s.tipo === "inscripcion");
      renderCabecera(); renderMiembros(); renderSolicitudes(); renderDestinatarios(); actualizarPreview();
    },
    errorDe("las inscripciones")
  ));

  unsubsClub.push(onSnapshot(
    collection(db, "clubes", id, "movimientos"),
    (snap) => { movimientos = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderFinanzas(); },
    errorDe("las finanzas")
  ));

  unsubsClub.push(onSnapshot(
    query(collection(db, "solicitudesEspacio"), where("clubId", "==", id)),
    (snap) => { solicitudesEspacio = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderSolicitudesEspacio(); },
    errorDe("las solicitudes de espacio")
  ));

  unsubsClub.push(onSnapshot(
    collection(db, "clubes", id, "mailings"),
    (snap) => { mailings = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(porFechaDesc); renderHistorialMailing(); },
    errorDe("el historial de correos")
  ));
}

function renderSelector() {
  const wrap = $("selector-wrap");
  const select = $("select-club");
  wrap.style.display = clubes.length > 1 ? "" : "none";
  select.innerHTML = clubes
    .map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}${c.esPrueba ? " (prueba)" : ""}</option>`)
    .join("");
  select.value = clubId;
}
$("select-club").addEventListener("change", (e) => {
  clubId = e.target.value;
  mostrarEstado($("estado-general"), "");
  suscribirClub();
  renderTodo();
});

function renderTodo() {
  renderCabecera();
  renderMiembros();
  renderSolicitudes();
  renderDestinatarios();
  actualizarPreview();
  renderHistorialMailing();
  renderEspacios();
  renderSolicitudesEspacio();
  renderFinanzas();
  renderDatos();
}

/* ============================================================
   TABS
   ============================================================ */
document.querySelectorAll("#tabs .filtro-chip").forEach((btn) => {
  btn.addEventListener("click", () => abrirTab(btn.dataset.tab));
});
function abrirTab(nombre) {
  document.querySelectorAll("#tabs .filtro-chip").forEach((b) => b.classList.toggle("activo", b.dataset.tab === nombre));
  document.querySelectorAll(".admin-panel").forEach((p) => p.classList.toggle("activo", p.id === "tab-" + nombre));
}

/* ============================================================
   CABECERA + ACCIONES RÁPIDAS
   ============================================================ */
function renderCabecera() {
  const c = club();
  if (!c) return;
  $("banner-espejo").style.display = actuaComoAdmin() ? "" : "none";
  $("enc-modo").textContent = actuaComoAdmin() ? "Modo espejo · administrador" : "Encargado";
  $("club-nombre").textContent = c.nombre || "";
  $("club-subtitulo").textContent = c.encargadoNombre
    ? `Encargado: ${c.encargadoNombre}${c.encargadoEmail ? " (" + c.encargadoEmail + ")" : ""}`
    : (c.encargadoEmail ? `Encargado: ${c.encargadoEmail}` : "Este club todavía no tiene encargado asignado.");
  const nM = miembros().length;
  const nP = pendientes().length;
  $("club-resumen").innerHTML = `
    <span><strong>${nM}</strong> ${nM === 1 ? "miembro" : "miembros"}</span>
    <span><strong>${nP}</strong> ${nP === 1 ? "solicitud pendiente" : "solicitudes pendientes"}</span>
    <span class="etiqueta-estado ${c.inscripcionesCerradas ? "estado-rechazado" : "estado-aprobado"}">
      ${c.inscripcionesCerradas ? "inscripciones cerradas" : "inscripciones abiertas"}
    </span>
    ${c.esPrueba ? '<span class="etiqueta-estado estado-pendiente">club de prueba</span>' : ""}
  `;
  $("btn-inscripciones").textContent = c.inscripcionesCerradas ? "Reabrir inscripciones" : "Pausar inscripciones";
  const tabSol = document.querySelector('#tabs [data-tab="solicitudes"]');
  tabSol.textContent = nP ? `Solicitudes (${nP})` : "Solicitudes";
}

$("btn-inscripciones").addEventListener("click", async (e) => {
  const c = club();
  if (!c) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "clubes", c.id), { inscripcionesCerradas: !c.inscripcionesCerradas });
    mostrarEstado($("estado-general"), c.inscripcionesCerradas ? "Inscripciones reabiertas." : "Inscripciones pausadas.", "ok");
  } catch (err) {
    console.error(err);
    mostrarEstado($("estado-general"), "No se pudo cambiar el estado de las inscripciones.", "error");
  } finally {
    btn.disabled = false;
  }
});

$("btn-copiar").addEventListener("click", async () => {
  const correos = miembros().map((s) => s.email).filter(Boolean);
  if (correos.length === 0) {
    mostrarEstado($("estado-general"), "No hay correos para copiar.", "error");
    return;
  }
  try {
    await navigator.clipboard.writeText(correos.join(", "));
    mostrarEstado($("estado-general"), `Se copiaron ${correos.length} correos. Pégalos en el campo CCO de tu correo.`, "ok");
  } catch {
    mostrarEstado($("estado-general"), "No se pudo copiar al portapapeles.", "error");
  }
});

$("btn-excel").addEventListener("click", () => {
  const c = club();
  if (!c) return;
  if (!window.XLSX) { alert("No se pudo cargar la librería de Excel. Recarga la página."); return; }
  const m = miembros();
  const p = pendientes();
  if (m.length === 0 && p.length === 0) { alert(`"${c.nombre}" todavía no tiene miembros ni solicitudes.`); return; }
  const encabezados = ["Nombre", "Correo", "Teléfono", "Fecha", "Origen", "Mensaje / nota"];
  const aFila = (s) => ({
    "Nombre": s.nombre || "",
    "Correo": s.email || "",
    "Teléfono": s.telefono || "",
    "Fecha": fechaTexto(s.fecha),
    "Origen": s.origen === "manual" ? "Manual" : "Formulario",
    "Mensaje / nota": s.mensaje || ""
  });
  const anchos = [{ wch: 30 }, { wch: 34 }, { wch: 18 }, { wch: 18 }, { wch: 12 }, { wch: 50 }];
  const wb = XLSX.utils.book_new();
  const h1 = XLSX.utils.json_to_sheet(m.map(aFila), { header: encabezados });
  h1["!cols"] = anchos;
  XLSX.utils.book_append_sheet(wb, h1, "Miembros");
  if (p.length) {
    const h2 = XLSX.utils.json_to_sheet(p.map(aFila), { header: encabezados });
    h2["!cols"] = anchos;
    XLSX.utils.book_append_sheet(wb, h2, "Pendientes");
  }
  XLSX.writeFile(wb, `miembros-${nombreArchivo(c.nombre)}.xlsx`);
});

function nombreArchivo(t) {
  return String(t || "club").replace(/[^a-z0-9áéíóúñü]+/gi, "_");
}

function cambiarEstado(id, estado) {
  return updateDoc(doc(db, "solicitudes", id), { estado }).catch((err) => {
    console.error(err);
    mostrarEstado($("estado-general"), "No se pudo actualizar la solicitud.", "error");
  });
}

/* ============================================================
   MIEMBROS + INSCRIPCIÓN MANUAL
   ============================================================ */
const formMiembro = $("form-miembro");
$("btn-toggle-miembro").addEventListener("click", () => {
  formMiembro.style.display = formMiembro.style.display === "none" ? "flex" : "none";
  if (formMiembro.style.display !== "none") formMiembro.nombre.focus();
});
$("btn-cancelar-miembro").addEventListener("click", () => {
  formMiembro.reset();
  formMiembro.style.display = "none";
});

formMiembro.addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = club();
  const estado = formMiembro.querySelector("[data-estado]");
  const btn = formMiembro.querySelector('button[type="submit"]');
  if (!c || btn.disabled) return;
  const d = Object.fromEntries(new FormData(formMiembro).entries());
  const email = (d.email || "").trim().toLowerCase();

  const existente = solicitudes.find((s) => (s.email || "").toLowerCase() === email && ["aprobado", "pendiente"].includes(s.estado));
  if (existente && existente.estado === "aprobado") {
    mostrarEstado(estado, `${email} ya es miembro del club.`, "error");
    return;
  }
  btn.disabled = true;
  try {
    if (existente && existente.estado === "pendiente") {
      await updateDoc(doc(db, "solicitudes", existente.id), { estado: "aprobado" });
      mostrarEstado(estado, `${existente.nombre || email} tenía una solicitud pendiente: quedó aprobada.`, "ok");
    } else {
      await addDoc(collection(db, "solicitudes"), {
        tipo: "inscripcion",
        club: c.nombre,
        clubId: c.id,
        nombre: (d.nombre || "").trim(),
        email,
        telefono: (d.telefono || "").trim(),
        mensaje: (d.mensaje || "").trim(),
        estado: "aprobado",
        origen: "manual",
        agregadoPor: emailUsuario,
        ...(c.esPrueba ? { esPrueba: true } : {}),
        fecha: serverTimestamp()
      });
      mostrarEstado(estado, `${(d.nombre || "").trim()} quedó inscrito en el club.`, "ok");
    }
    formMiembro.reset();
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "No se pudo agregar. " + (err.code === "permission-denied" ? "Sin permisos (revisa las reglas)." : ""), "error");
  } finally {
    btn.disabled = false;
  }
});

function renderMiembros() {
  const cont = $("lista-miembros");
  const lista = miembros();
  if (lista.length === 0) {
    cont.innerHTML = '<p class="ayuda">Este club todavía no tiene miembros aprobados.</p>';
    return;
  }
  cont.innerHTML = `
    <div class="tabla-wrap">
      <table class="tabla-miembros">
        <thead><tr><th>Nombre</th><th>Correo</th><th>Teléfono</th><th>Inscripción</th><th></th></tr></thead>
        <tbody>
          ${lista.map((s) => `
            <tr>
              <td>${esc(s.nombre)} ${s.origen === "manual" ? '<span class="etiqueta-estado estado-manual">manual</span>' : ""}</td>
              <td><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></td>
              <td>${esc(s.telefono)}</td>
              <td>${fechaTexto(s.fecha)}</td>
              <td><button class="btn-baja" data-baja="${esc(s.id)}" type="button">Dar de baja</button></td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
  cont.querySelectorAll("[data-baja]").forEach((b) => {
    b.addEventListener("click", () => {
      const s = solicitudes.find((x) => x.id === b.dataset.baja);
      if (s && confirm(`¿Dar de baja a ${s.nombre || "esta persona"} del club?`)) cambiarEstado(s.id, "baja");
    });
  });
}

/* ============================================================
   SOLICITUDES
   ============================================================ */
function renderSolicitudes() {
  const contP = $("lista-pendientes");
  const p = pendientes().sort(porFechaDesc);
  contP.innerHTML = p.length ? "" : '<p class="ayuda">No hay solicitudes pendientes.</p>';
  p.forEach((s) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div>
        <strong>${esc(s.nombre)}</strong>
        <p style="margin-top:4px; color:var(--text-dim); font-size:0.88rem;">${esc(s.email)} · ${esc(s.telefono)}</p>
        ${s.mensaje ? `<p style="margin-top:6px; font-size:0.88rem;">"${esc(s.mensaje)}"</p>` : ""}
        ${s.fecha ? `<p style="margin-top:6px; color:var(--text-dim); font-size:0.8rem;">${fechaTexto(s.fecha)}</p>` : ""}
      </div>
      <div class="item-admin__acciones">
        <button class="btn-aprobar" type="button">Aprobar</button>
        <button class="btn-rechazar" type="button">Rechazar</button>
      </div>`;
    item.querySelector(".btn-aprobar").addEventListener("click", (e) => { e.currentTarget.disabled = true; cambiarEstado(s.id, "aprobado"); });
    item.querySelector(".btn-rechazar").addEventListener("click", (e) => { e.currentTarget.disabled = true; cambiarEstado(s.id, "rechazado"); });
    contP.appendChild(item);
  });

  const contH = $("lista-historial");
  const h = solicitudes.filter((s) => ["rechazado", "baja"].includes(s.estado)).sort(porFechaDesc);
  contH.innerHTML = h.length ? "" : '<p class="ayuda">Sin rechazos ni bajas.</p>';
  h.forEach((s) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div>
        <span class="etiqueta-estado estado-${esc(s.estado)}">${esc(s.estado)}</span>
        <p style="margin-top:8px;"><strong>${esc(s.nombre)}</strong> · <span style="color:var(--text-dim); font-size:0.88rem;">${esc(s.email)}</span></p>
      </div>
      <div class="item-admin__acciones">
        <button class="btn-aprobar" type="button">Reincorporar</button>
      </div>`;
    item.querySelector(".btn-aprobar").addEventListener("click", (e) => { e.currentTarget.disabled = true; cambiarEstado(s.id, "aprobado"); });
    contH.appendChild(item);
  });
}

/* ============================================================
   MAILING con vista previa en vivo
   ============================================================ */
const formMailing = $("form-mailing");
const listaDest = $("destinatarios-lista");
const seleccionados = new Set();
let enviandoMailing = false;

function modoDestinatarios() {
  return formMailing.querySelector('[name="modoDest"]:checked').value;
}

function destinatariosActuales() {
  const conCorreo = miembros().filter((s) => s.email);
  const lista = modoDestinatarios() === "todos" ? conCorreo : conCorreo.filter((s) => seleccionados.has(s.email.toLowerCase()));
  const vistos = new Set();
  return lista.filter((s) => {
    const e = s.email.toLowerCase();
    if (vistos.has(e)) return false;
    vistos.add(e);
    return true;
  });
}

function renderDestinatarios() {
  const conCorreo = miembros().filter((s) => s.email);
  const correosValidos = new Set(conCorreo.map((s) => s.email.toLowerCase()));
  [...seleccionados].forEach((e) => { if (!correosValidos.has(e)) seleccionados.delete(e); });

  const todosLabel = formMailing.querySelector('[name="modoDest"][value="todos"]').parentElement;
  todosLabel.lastChild.textContent = ` Todos los miembros (${correosValidos.size})`;

  listaDest.style.display = modoDestinatarios() === "elegir" ? "" : "none";
  listaDest.innerHTML = conCorreo.length === 0
    ? '<p class="ayuda" style="margin:8px 0">No hay miembros con correo.</p>'
    : conCorreo.map((s) => `
        <label class="form__checkbox">
          <input type="checkbox" value="${esc(s.email.toLowerCase())}" ${seleccionados.has(s.email.toLowerCase()) ? "checked" : ""}>
          ${esc(s.nombre || s.email)} <span style="color:var(--text-dim); font-size:0.82rem;">${esc(s.email)}</span>
        </label>`).join("");
  actualizarBotonEnviar();
}

listaDest.addEventListener("change", (e) => {
  if (e.target.type !== "checkbox") return;
  if (e.target.checked) seleccionados.add(e.target.value);
  else seleccionados.delete(e.target.value);
  actualizarBotonEnviar();
  actualizarPreview();
});
formMailing.querySelectorAll('[name="modoDest"]').forEach((r) => r.addEventListener("change", () => {
  renderDestinatarios();
  actualizarPreview();
}));
formMailing.asunto.addEventListener("input", actualizarPreview);
formMailing.mensaje.addEventListener("input", actualizarPreview);

function actualizarBotonEnviar() {
  const n = destinatariosActuales().length;
  const btn = $("btn-enviar-mailing");
  btn.textContent = enviandoMailing ? "Enviando…" : (n ? `Enviar a ${n} ${n === 1 ? "persona" : "personas"}` : "Enviar");
  btn.disabled = enviandoMailing || n === 0;
}

function saludoPara(dest) {
  if (dest.length === 1 && dest[0].nombre) return `¡Hola, ${primerNombre(dest[0].nombre)}!`;
  return "¡Hola a todas y todos!";
}

function firmaActual() {
  const c = club();
  return {
    nombre: (usuario && usuario.displayName) || emailUsuario,
    rol: actuaComoAdmin() ? "Dirección de Asuntos Estudiantiles · Universidad Finis Terrae" : `Encargado/a de ${c ? c.nombre : ""}`
  };
}

let temporizadorPreview = null;
function actualizarPreview() {
  clearTimeout(temporizadorPreview);
  temporizadorPreview = setTimeout(() => {
    const c = club();
    if (!c) return;
    const dest = destinatariosActuales();
    const asunto = formMailing.asunto.value.trim();
    const mensaje = formMailing.mensaje.value;
    const firma = firmaActual();
    const cuerpo = textoAHtml(mensaje) || '<p style="margin:0 0 14px;color:#8a9096;">Aquí aparecerá tu mensaje…</p>';
    $("mail-preview").srcdoc = plantillaCorreo({
      imagenSrc: c.imagenUrl || "",
      etiqueta: c.nombre,
      titulo: asunto || "(Sin asunto)",
      saludo: saludoPara(dest),
      cuerpoHtml: cuerpo,
      firmaNombre: firma.nombre,
      firmaRol: firma.rol
    });
    $("mail-preview-bar").innerHTML = `
      <div><strong>De:</strong> ${esc(c.nombre)} · Clubes Finis &lt;${esc(emailUsuario)}&gt;</div>
      <div><strong>Para:</strong> ${dest.length ? `${dest.length} ${dest.length === 1 ? "persona" : "personas"} (copia oculta)` : "nadie seleccionado"}</div>
      <div><strong>Asunto:</strong> ${esc(asunto || "(Sin asunto)")}</div>`;
  }, 120);
}

async function enviarMailing(destinatarios, saludo, esPrueba) {
  const c = club();
  const asunto = formMailing.asunto.value.trim();
  const mensaje = formMailing.mensaje.value.trim();
  const estado = $("estado-mailing");
  if (!asunto || !mensaje) {
    mostrarEstado(estado, "Escribe el asunto y el mensaje.", "error");
    return false;
  }
  enviandoMailing = true;
  actualizarBotonEnviar();
  $("btn-mailing-prueba").disabled = true;
  mostrarEstado(estado, esPrueba ? "Enviando prueba…" : "Enviando… no cierres esta página.");
  try {
    const r = await llamarAppsScript("mailing_club", { clubId: c.id, asunto, mensaje, destinatarios, saludo }, usuario);
    if (!esPrueba) {
      await addDoc(collection(db, "clubes", c.id, "mailings"), {
        asunto,
        cantidad: r.enviados || destinatarios.length,
        enviadoPor: emailUsuario,
        fecha: serverTimestamp()
      }).catch((err) => console.error("historial mailing:", err));
    }
    mostrarEstado(estado, esPrueba
      ? `Prueba enviada a ${emailUsuario}. Revisa tu bandeja en 1–2 minutos.`
      : `Correo enviado a ${r.enviados || destinatarios.length} ${destinatarios.length === 1 ? "persona" : "personas"}.`, "ok");
    return true;
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "No se pudo enviar: " + err.message, "error");
    return false;
  } finally {
    enviandoMailing = false;
    $("btn-mailing-prueba").disabled = false;
    actualizarBotonEnviar();
  }
}

formMailing.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (enviandoMailing) return;
  const dest = destinatariosActuales();
  if (dest.length === 0) return;
  const asunto = formMailing.asunto.value.trim();
  if (!confirm(`¿Enviar "${asunto}" a ${dest.length} ${dest.length === 1 ? "persona" : "personas"}?`)) return;
  const ok = await enviarMailing(dest.map((s) => s.email.toLowerCase()), saludoPara(dest), false);
  if (ok) {
    formMailing.asunto.value = "";
    formMailing.mensaje.value = "";
    actualizarPreview();
  }
});

$("btn-mailing-prueba").addEventListener("click", () => {
  if (enviandoMailing) return;
  enviarMailing([emailUsuario], saludoPara(destinatariosActuales()), true);
});

function renderHistorialMailing() {
  const cont = $("historial-mailing");
  if (!mailings.length) { cont.innerHTML = ""; return; }
  cont.innerHTML = `
    <p style="margin:10px 0 6px; font-size:0.84rem; font-weight:600;">Últimos envíos</p>
    <ul class="historial-mail">
      ${mailings.slice(0, 6).map((m) => `<li>${esc(fechaTexto(m.fecha))} · <strong>${esc(m.asunto)}</strong> · ${esc(m.cantidad)} personas</li>`).join("")}
    </ul>`;
}

/* ============================================================
   ESPACIOS
   ============================================================ */
const modalEspacio = $("modal-espacio");
const formEspacio = $("form-espacio");
let focoPrevio = null;

function abrirModalEspacio(espacioId = "") {
  const activos = espacios.filter((e) => e.activo !== false);
  if (activos.length === 0) {
    abrirTab("espacios");
    mostrarEstado($("estado-general"), "Todavía no hay espacios disponibles para solicitar.", "error");
    return;
  }
  $("select-espacio").innerHTML = activos.map((e) => `<option value="${esc(e.id)}">${esc(e.nombre)}</option>`).join("");
  if (espacioId) $("select-espacio").value = espacioId;
  formEspacio.fecha.min = hoyISO();
  mostrarDetalleEspacio();
  mostrarEstado(formEspacio.querySelector("[data-estado]"), "");
  focoPrevio = document.activeElement;
  modalEspacio.classList.add("abierto");
  modalEspacio.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}
function cerrarModalEspacio() {
  modalEspacio.classList.remove("abierto");
  modalEspacio.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  if (focoPrevio && focoPrevio.focus) focoPrevio.focus();
}
function mostrarDetalleEspacio() {
  const e = espacios.find((x) => x.id === $("select-espacio").value);
  $("detalle-espacio").textContent = e
    ? [e.ubicacion, e.capacidad ? `Capacidad: ${e.capacidad} personas` : "", e.descripcion].filter(Boolean).join(" · ")
    : "";
}
$("select-espacio").addEventListener("change", mostrarDetalleEspacio);
$("btn-abrir-espacio").addEventListener("click", () => abrirModalEspacio());
$("cerrar-modal-espacio").addEventListener("click", cerrarModalEspacio);
modalEspacio.addEventListener("click", (e) => { if (e.target === modalEspacio) cerrarModalEspacio(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modalEspacio.classList.contains("abierto")) cerrarModalEspacio(); });

formEspacio.addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = club();
  const estado = formEspacio.querySelector("[data-estado]");
  const btn = formEspacio.querySelector('button[type="submit"]');
  if (!c || btn.disabled) return;
  const d = Object.fromEntries(new FormData(formEspacio).entries());
  const esp = espacios.find((x) => x.id === d.espacioId);
  if (!esp) { mostrarEstado(estado, "Elige un espacio.", "error"); return; }
  if (d.horaFin <= d.horaInicio) { mostrarEstado(estado, "La hora de término debe ser después de la de inicio.", "error"); return; }
  if (d.fecha < hoyISO()) { mostrarEstado(estado, "La fecha no puede ser pasada.", "error"); return; }

  const datos = {
    clubId: c.id,
    clubNombre: c.nombre,
    espacioId: esp.id,
    espacioNombre: esp.nombre,
    fecha: d.fecha,
    horaInicio: d.horaInicio,
    horaFin: d.horaFin,
    asistentes: Number(d.asistentes) || 0,
    motivo: (d.motivo || "").trim(),
    solicitanteEmail: emailUsuario,
    solicitanteNombre: (usuario && usuario.displayName) || emailUsuario
  };

  btn.disabled = true;
  mostrarEstado(estado, "Enviando…");
  try {
    await addDoc(collection(db, "solicitudesEspacio"), { ...datos, estado: "pendiente", creado: serverTimestamp() });
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "No se pudo guardar la solicitud. " + (err.code === "permission-denied" ? "Sin permisos." : ""), "error");
    btn.disabled = false;
    return;
  }
  try {
    await llamarAppsScript("solicitud_espacio", datos, usuario);
    mostrarEstado(estado, "Solicitud enviada. Te llegó una copia al correo.", "ok");
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "La solicitud quedó guardada, pero no se pudo enviar el correo: " + err.message, "error");
  }
  formEspacio.reset();
  btn.disabled = false;
  setTimeout(() => { if (modalEspacio.classList.contains("abierto")) cerrarModalEspacio(); abrirTab("espacios"); }, 1600);
});

function renderEspacios() {
  const cont = $("espacios-grid");
  if (!cont) return;
  const activos = espacios.filter((e) => e.activo !== false);
  if (activos.length === 0) {
    cont.innerHTML = '<p class="ayuda">La administración todavía no ha publicado espacios.</p>';
    return;
  }
  cont.innerHTML = activos.map((e) => `
    <div class="espacio-card">
      <h4>${esc(e.nombre)}</h4>
      ${e.ubicacion ? `<p>${esc(e.ubicacion)}</p>` : ""}
      ${e.capacidad ? `<p>Capacidad: ${esc(e.capacidad)} personas</p>` : ""}
      ${e.descripcion ? `<p>${esc(e.descripcion)}</p>` : ""}
      <button class="btn btn--primary btn--sm" type="button" data-pedir="${esc(e.id)}">Solicitar</button>
    </div>`).join("");
  cont.querySelectorAll("[data-pedir]").forEach((b) => b.addEventListener("click", () => abrirModalEspacio(b.dataset.pedir)));
}

function renderSolicitudesEspacio() {
  const cont = $("lista-sol-espacio");
  const lista = [...solicitudesEspacio].sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
  if (lista.length === 0) {
    cont.innerHTML = '<p class="ayuda">Este club todavía no ha pedido espacios.</p>';
    return;
  }
  cont.innerHTML = "";
  lista.forEach((s) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div>
        <span class="etiqueta-estado estado-${esc(s.estado)}">${esc(s.estado)}</span>
        <p style="margin-top:8px;"><strong>${esc(s.espacioNombre)}</strong> · ${esc(fechaLarga(s.fecha))}, ${esc(s.horaInicio)} a ${esc(s.horaFin)}</p>
        <p style="margin-top:4px; color:var(--text-dim); font-size:0.86rem;">${esc(s.motivo)}${s.asistentes ? ` · ${esc(s.asistentes)} asistentes` : ""}</p>
        ${s.comentarioAdmin ? `<p style="margin-top:6px; font-size:0.86rem;"><strong>Respuesta:</strong> ${esc(s.comentarioAdmin)}</p>` : ""}
        <p style="margin-top:4px; color:var(--text-dim); font-size:0.8rem;">Pedido por ${esc(s.solicitanteNombre || s.solicitanteEmail)}</p>
      </div>
      ${s.estado === "pendiente" ? '<div class="item-admin__acciones"><button class="btn-rechazar" type="button">Cancelar</button></div>' : ""}`;
    const btn = item.querySelector(".btn-rechazar");
    if (btn) btn.addEventListener("click", async () => {
      if (!confirm("¿Cancelar esta solicitud de espacio?")) return;
      btn.disabled = true;
      try {
        await updateDoc(doc(db, "solicitudesEspacio", s.id), { estado: "cancelada" });
      } catch (err) {
        console.error(err);
        btn.disabled = false;
        mostrarEstado($("estado-general"), "No se pudo cancelar la solicitud.", "error");
      }
    });
    cont.appendChild(item);
  });
}

/* ============================================================
   FINANZAS — ingresos, egresos y comprobantes (base64)
   El comprobante se guarda en un documento aparte para que la lista cargue rápido.
   ============================================================ */
const formMov = $("form-movimiento");
formMov.fecha.value = hoyISO();

function movimientosOrdenados() {
  return [...movimientos].sort((a, b) => (b.fecha || "").localeCompare(a.fecha || "") || porCreado(b) - porCreado(a));
}
function porCreado(m) {
  return m.creado && m.creado.toMillis ? m.creado.toMillis() : 0;
}

formMov.addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = club();
  const estado = formMov.querySelector("[data-estado]");
  const btn = formMov.querySelector('button[type="submit"]');
  if (!c || btn.disabled) return;
  const d = Object.fromEntries(new FormData(formMov).entries());
  const monto = Math.round(Number(d.monto));
  if (!monto || monto <= 0) { mostrarEstado(estado, "Ingresa un monto válido.", "error"); return; }
  const archivo = $("input-comprobante").files[0];

  btn.disabled = true;
  mostrarEstado(estado, archivo ? "Procesando comprobante…" : "Guardando…");
  try {
    const comp = archivo ? await prepararComprobante(archivo) : null;
    const movRef = doc(collection(db, "clubes", c.id, "movimientos"));
    const batch = writeBatch(db);
    batch.set(movRef, {
      tipo: d.tipo === "egreso" ? "egreso" : "ingreso",
      monto,
      fecha: d.fecha,
      concepto: (d.concepto || "").trim(),
      tieneComprobante: !!comp,
      comprobanteNombre: comp ? comp.nombre : "",
      comprobanteTipo: comp ? comp.tipo : "",
      registradoPor: emailUsuario,
      creado: serverTimestamp()
    });
    if (comp) {
      batch.set(doc(db, "clubes", c.id, "comprobantes", movRef.id), {
        dataUrl: comp.dataUrl,
        nombre: comp.nombre,
        tipo: comp.tipo,
        creado: serverTimestamp()
      });
    }
    await batch.commit();
    mostrarEstado(estado, "Movimiento guardado.", "ok");
    const tipoAnterior = formMov.tipo.value;
    formMov.reset();
    formMov.tipo.value = tipoAnterior;
    formMov.fecha.value = hoyISO();
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, err.message && !err.code ? err.message : "No se pudo guardar el movimiento.", "error");
  } finally {
    btn.disabled = false;
  }
});

function renderFinanzas() {
  const ingresos = movimientos.filter((m) => m.tipo === "ingreso").reduce((t, m) => t + (Number(m.monto) || 0), 0);
  const egresos = movimientos.filter((m) => m.tipo === "egreso").reduce((t, m) => t + (Number(m.monto) || 0), 0);
  const saldo = ingresos - egresos;
  $("fin-resumen").innerHTML = `
    <div class="fin-card"><div class="fin-card__label">Ingresos</div><div class="fin-card__valor monto-ingreso">${formatoCLP(ingresos)}</div></div>
    <div class="fin-card"><div class="fin-card__label">Egresos</div><div class="fin-card__valor monto-egreso">${formatoCLP(egresos)}</div></div>
    <div class="fin-card"><div class="fin-card__label">Saldo</div><div class="fin-card__valor ${saldo < 0 ? "monto-egreso" : ""}">${formatoCLP(saldo)}</div></div>`;

  const cont = $("lista-movimientos");
  const lista = movimientosOrdenados();
  if (lista.length === 0) {
    cont.innerHTML = '<p class="ayuda">Todavía no hay movimientos registrados.</p>';
    return;
  }
  cont.innerHTML = `
    <div class="tabla-wrap">
      <table class="tabla-miembros">
        <thead><tr><th>Fecha</th><th>Concepto</th><th class="num">Monto</th><th>Comprobante</th><th></th></tr></thead>
        <tbody>
          ${lista.map((m) => `
            <tr>
              <td style="white-space:nowrap">${esc(fechaCorta(m.fecha))}</td>
              <td>${esc(m.concepto)}<div style="color:var(--text-dim); font-size:0.78rem;">${esc(m.registradoPor || "")}</div></td>
              <td class="num ${m.tipo === "egreso" ? "monto-egreso" : "monto-ingreso"}">${m.tipo === "egreso" ? "−" : "+"}${formatoCLP(m.monto)}</td>
              <td>${m.tieneComprobante
                ? `<button class="btn-mini btn-editar" type="button" data-ver="${esc(m.id)}">${m.comprobanteTipo === "application/pdf" ? "Ver PDF" : "Ver imagen"}</button>`
                : '<span style="color:var(--text-dim); font-size:0.82rem;">—</span>'}</td>
              <td><button class="btn-baja" type="button" data-borrar="${esc(m.id)}">Eliminar</button></td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
  cont.querySelectorAll("[data-ver]").forEach((b) => b.addEventListener("click", () => verComprobante(b.dataset.ver, b)));
  cont.querySelectorAll("[data-borrar]").forEach((b) => b.addEventListener("click", () => borrarMovimiento(b.dataset.borrar)));
}

async function verComprobante(movId, btn) {
  const c = club();
  const m = movimientos.find((x) => x.id === movId);
  // la ventana se abre antes de la espera para que el navegador no la bloquee
  const ventana = window.open("", "_blank");
  if (ventana) ventana.document.write("<p style='font-family:sans-serif'>Cargando comprobante…</p>");
  btn.disabled = true;
  try {
    const snap = await getDoc(doc(db, "clubes", c.id, "comprobantes", movId));
    if (!snap.exists()) throw new Error("No se encontró el comprobante.");
    const url = dataUrlABlobUrl(snap.data().dataUrl);
    if (ventana) {
      ventana.location.href = url;
    } else {
      const a = document.createElement("a");
      a.href = url;
      a.download = (m && m.comprobanteNombre) || "comprobante";
      a.click();
    }
  } catch (err) {
    console.error(err);
    if (ventana) ventana.close();
    mostrarEstado($("estado-general"), "No se pudo abrir el comprobante.", "error");
  } finally {
    btn.disabled = false;
  }
}

async function borrarMovimiento(movId) {
  const c = club();
  const m = movimientos.find((x) => x.id === movId);
  if (!m || !confirm(`¿Eliminar "${m.concepto}" por ${formatoCLP(m.monto)}? También se borra su comprobante.`)) return;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "clubes", c.id, "movimientos", movId));
    if (m.tieneComprobante) batch.delete(doc(db, "clubes", c.id, "comprobantes", movId));
    await batch.commit();
  } catch (err) {
    console.error(err);
    mostrarEstado($("estado-general"), "No se pudo eliminar el movimiento.", "error");
  }
}

$("btn-excel-finanzas").addEventListener("click", () => {
  const c = club();
  if (!window.XLSX) { alert("No se pudo cargar la librería de Excel. Recarga la página."); return; }
  if (!movimientos.length) { alert("No hay movimientos para exportar."); return; }
  const filas = movimientosOrdenados().map((m) => ({
    "Fecha": fechaCorta(m.fecha),
    "Tipo": m.tipo === "egreso" ? "Egreso" : "Ingreso",
    "Concepto": m.concepto || "",
    "Monto": m.tipo === "egreso" ? -Number(m.monto) : Number(m.monto),
    "Comprobante": m.tieneComprobante ? "Sí" : "No",
    "Registrado por": m.registradoPor || ""
  }));
  const hoja = XLSX.utils.json_to_sheet(filas);
  hoja["!cols"] = [{ wch: 12 }, { wch: 10 }, { wch: 44 }, { wch: 14 }, { wch: 12 }, { wch: 30 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hoja, "Finanzas");
  XLSX.writeFile(wb, `finanzas-${nombreArchivo(c.nombre)}.xlsx`);
});

/* ============================================================
   DATOS DEL CLUB (lo que el encargado puede editar)
   ============================================================ */
const formDatos = $("form-datos");
const inputImagen = $("input-imagen-club");
const previewImagen = $("preview-imagen-club");
const btnQuitarImagen = $("btn-quitar-imagen");
let datosCargadosPara = "";
let imagenNueva; // undefined = sin cambios · "" = quitar · dataURL = nueva

function pintarPreviewImagen(src) {
  previewImagen.src = src || "";
  previewImagen.style.display = src ? "block" : "none";
  btnQuitarImagen.style.display = src ? "" : "none";
}

function renderDatos() {
  const c = club();
  if (!c || datosCargadosPara === c.id) return; // no pisar lo que se está escribiendo
  datosCargadosPara = c.id;
  imagenNueva = undefined;
  inputImagen.value = "";
  formDatos.descripcion.value = c.descripcion || "";
  formDatos.whatsapp.value = c.whatsapp || "";
  formDatos.otroLink.value = c.otroLink || "";
  formDatos.otroLinkLabel.value = c.otroLinkLabel || "";
  pintarPreviewImagen(c.imagenUrl);
  mostrarEstado(formDatos.querySelector("[data-estado]"), "");
}

inputImagen.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  imagenNueva = await redimensionarImagen(file);
  pintarPreviewImagen(imagenNueva);
});
btnQuitarImagen.addEventListener("click", () => {
  imagenNueva = "";
  inputImagen.value = "";
  pintarPreviewImagen("");
});

formDatos.addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = club();
  const estado = formDatos.querySelector("[data-estado]");
  const btn = formDatos.querySelector('button[type="submit"]');
  if (!c || btn.disabled) return;
  const cambios = {
    descripcion: formDatos.descripcion.value.trim(),
    whatsapp: formDatos.whatsapp.value.trim(),
    otroLink: formDatos.otroLink.value.trim(),
    otroLinkLabel: formDatos.otroLinkLabel.value.trim()
  };
  if (imagenNueva !== undefined) cambios.imagenUrl = imagenNueva;
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "clubes", c.id), cambios);
    imagenNueva = undefined;
    mostrarEstado(estado, "Cambios guardados. Ya se ven en el sitio.", "ok");
    actualizarPreview();
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "No se pudieron guardar los cambios.", "error");
  } finally {
    btn.disabled = false;
  }
});
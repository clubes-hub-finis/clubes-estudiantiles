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
  setDoc,
  deleteDoc,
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
  llamarAppsScript,
  colorParaCategoria,
  colorDeClub,
  PALETA_CATEGORIAS,
  monograma,
  confirmar,
  avisar,
  semestreActual,
  nombreSemestre,
  hitosDeClub,
  partesFecha,
  codigoAleatorio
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
let actividades = [];
let recursos = [];

let unsubClubes = null;
let unsubEspacios = null;
let unsubRecursos = null;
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
  if (unsubRecursos) unsubRecursos();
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
  $("avatar-usuario").textContent = (user.displayName || user.email || "E").trim().charAt(0).toUpperCase();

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

  // recursos que la DAE comparte con todos los encargados
  unsubRecursos = onSnapshot(doc(db, "configuracion", "recursos"), (d) => {
    recursos = d.exists() ? (d.data().items || []) : [];
    renderInicio();
  }, (err) => console.error("recursos:", err));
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
  solicitudes = []; movimientos = []; solicitudesEspacio = []; mailings = []; actividades = [];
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
      renderCabecera(); renderMiembros(); renderSolicitudes(); renderDestinatarios(); actualizarPreview(); renderInicio();
    },
    errorDe("las inscripciones")
  ));

  unsubsClub.push(onSnapshot(
    collection(db, "clubes", id, "movimientos"),
    (snap) => { movimientos = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderFinanzas(); renderInicio(); },
    errorDe("las finanzas")
  ));

  unsubsClub.push(onSnapshot(
    query(collection(db, "solicitudesEspacio"), where("clubId", "==", id)),
    (snap) => { solicitudesEspacio = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderSolicitudesEspacio(); renderInicio(); },
    errorDe("las solicitudes de espacio")
  ));

  unsubsClub.push(onSnapshot(
    query(collection(db, "actividades"), where("clubId", "==", id)),
    (snap) => { actividades = snap.docs.map((d) => ({ id: d.id, ...d.data() })); renderActividades(); renderInicio(); },
    errorDe("las actividades (¿actualizaste las reglas de Firestore?)")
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
  renderActividades();
  renderInicio();
}

/* ============================================================
   TABS
   ============================================================ */
document.querySelectorAll("#tabs [data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => abrirTab(btn.dataset.tab));
});
document.querySelectorAll("[data-ir]").forEach((btn) => {
  btn.addEventListener("click", () => abrirTab(btn.dataset.ir));
});
function abrirTab(nombre) {
  document.querySelectorAll("#tabs [data-tab]").forEach((b) => {
    const activo = b.dataset.tab === nombre;
    b.classList.toggle("activo", activo);
    if (activo) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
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
  // interruptor de inscripciones
  const abiertas = !c.inscripcionesCerradas;
  $("btn-inscripciones").setAttribute("aria-checked", abiertas ? "true" : "false");
  $("txt-inscripciones").textContent = abiertas ? "Inscripciones abiertas" : "Inscripciones pausadas";
  // contador de solicitudes en la barra lateral
  const cuenta = document.querySelector('[data-cuenta="solicitudes"]');
  cuenta.textContent = nP;
  cuenta.hidden = nP === 0;
  // identidad del club: su color y su monograma
  const color = colorDeClub(c);
  const mono = monograma(c.nombre);
  $("pantalla-panel").style.setProperty("--club-color", color);
  $("lateral-mono").textContent = mono;
  $("lateral-nombre").textContent = c.nombre || "";
  $("cabecera-deco").textContent = mono;
}

$("btn-inscripciones").addEventListener("click", async (e) => {
  const c = club();
  if (!c) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "clubes", c.id), { inscripcionesCerradas: !c.inscripcionesCerradas });
    avisar(c.inscripcionesCerradas ? "Inscripciones reabiertas: el botón vuelve a aparecer en el sitio." : "Inscripciones pausadas: nadie nuevo puede inscribirse.", "ok");
  } catch (err) {
    console.error(err);
    avisar("No se pudo cambiar el estado de las inscripciones.", "error");
  } finally {
    btn.disabled = false;
  }
});

$("btn-copiar-link").addEventListener("click", async () => {
  const c = club();
  if (!c) return;
  const url = new URL("index.html?club=" + encodeURIComponent(c.id), location.href).href;
  try {
    await navigator.clipboard.writeText(url);
    avisar("Link copiado. Al abrirlo se muestra la ficha del club con el botón para inscribirse.", "ok");
  } catch {
    avisar("No se pudo copiar. El link es: " + url, "error");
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
  if (!window.XLSX) { avisar("No se pudo cargar la librería de Excel. Recarga la página.", "error"); return; }
  const m = miembros();
  const p = pendientes();
  if (m.length === 0 && p.length === 0) { avisar(`«${c.nombre}» todavía no tiene miembros ni solicitudes.`, "error"); return; }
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

function coincideTexto(s, texto) {
  if (!texto) return true;
  const t = texto.toLowerCase();
  return [s.nombre, s.email, s.telefono].some((v) => String(v || "").toLowerCase().includes(t));
}
$("buscar-miembros").addEventListener("input", renderMiembros);
$("buscar-solicitudes").addEventListener("input", renderSolicitudes);

function renderMiembros() {
  const cont = $("lista-miembros");
  const texto = $("buscar-miembros").value.trim();
  const todos = miembros();
  const lista = todos.filter((s) => coincideTexto(s, texto));
  if (lista.length === 0) {
    cont.innerHTML = todos.length
      ? '<p class="ayuda">Nadie coincide con esa búsqueda.</p>'
      : '<p class="ayuda">Este club todavía no tiene miembros aprobados.</p>';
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
    b.addEventListener("click", async () => {
      const s = solicitudes.find((x) => x.id === b.dataset.baja);
      if (!s) return;
      const ok = await confirmar({
        titulo: `¿Dar de baja a ${s.nombre || "esta persona"}?`,
        mensaje: "Deja de ser miembro y no recibe más correos del club. Puedes reincorporarla desde el historial de Solicitudes.",
        aceptar: "Dar de baja",
        peligro: true
      });
      if (ok) cambiarEstado(s.id, "baja");
    });
  });
}

/* ============================================================
   SOLICITUDES
   ============================================================ */
function renderSolicitudes() {
  const contP = $("lista-pendientes");
  const textoBusqueda = $("buscar-solicitudes").value.trim();
  const p = pendientes().filter((s) => coincideTexto(s, textoBusqueda)).sort(porFechaDesc);
  contP.innerHTML = p.length ? "" : (textoBusqueda ? '<p class="ayuda">Nadie coincide con esa búsqueda.</p>' : '<p class="ayuda">No hay solicitudes pendientes.</p>');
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
  const h = solicitudes.filter((s) => ["rechazado", "baja"].includes(s.estado) && coincideTexto(s, textoBusqueda)).sort(porFechaDesc);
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
  const confirmado = await confirmar({
    titulo: `¿Enviar «${asunto}»?`,
    mensaje: `Le llegará a ${dest.length} ${dest.length === 1 ? "persona" : "personas"}, en copia oculta.`,
    aceptar: "Enviar correo"
  });
  if (!confirmado) return;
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
      const ok = await confirmar({ titulo: "¿Cancelar esta solicitud de espacio?", aceptar: "Sí, cancelar", cancelar: "No", peligro: true });
      if (!ok) return;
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
  if (!m) return;
  const ok = await confirmar({
    titulo: `¿Eliminar «${m.concepto}»?`,
    mensaje: `Movimiento por ${formatoCLP(m.monto)}. También se borra su comprobante.`,
    aceptar: "Eliminar",
    peligro: true
  });
  if (!ok) return;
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
  if (!window.XLSX) { avisar("No se pudo cargar la librería de Excel. Recarga la página.", "error"); return; }
  if (!movimientos.length) { avisar("No hay movimientos para exportar.", "error"); return; }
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
  pintarOpcionesColor(c);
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
  const colorElegido = (formDatos.querySelector('[name="color"]:checked') || {}).value || "";
  if (colorElegido !== (c.color || "")) cambios.color = colorElegido;
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "clubes", c.id), cambios);
    imagenNueva = undefined;
    mostrarEstado(estado, "Cambios guardados. Ya se ven en el sitio.", "ok");
    avisar("Cambios guardados. Ya se ven en el sitio.", "ok");
    actualizarPreview();
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "No se pudieron guardar los cambios." + (err.code === "permission-denied" ? " Falta actualizar las reglas de Firestore." : ""), "error");
  } finally {
    btn.disabled = false;
  }
});

/* ============================================================
   INICIO DEL CLUB — lo que el encargado necesita ver al entrar
   Usa los datos que el panel ya carga: no suma lecturas.
   ============================================================ */
const PLANTILLAS = [
  {
    nombre: "Recordatorio de actividad",
    asunto: "Recordatorio: nuestra próxima actividad",
    mensaje: "Les recordamos nuestra próxima actividad.\n\nDía:\nHora:\nLugar:\n\nSi no pueden venir, avísennos respondiendo este correo. ¡Nos vemos!"
  },
  {
    nombre: "Bienvenida a nuevos",
    asunto: "¡Bienvenidos al club!",
    mensaje: "Qué bueno tenerlos en el club. Les contamos cómo funcionamos:\n\nNos juntamos:\nNuestro grupo de WhatsApp:\n\nCualquier duda, respondan este correo y los ayudamos."
  },
  {
    nombre: "Cambio de horario o lugar",
    asunto: "Cambio en nuestra próxima actividad",
    mensaje: "Les avisamos un cambio en la próxima actividad.\n\nAntes:\nAhora:\n\nPerdón por el aviso con poco tiempo. ¡Los esperamos!"
  }
];

function pintarPlantillas() {
  const cont = $("plantillas");
  if (!cont || cont.childElementCount) return;
  PLANTILLAS.forEach((p) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "plantilla";
    b.textContent = p.nombre;
    b.addEventListener("click", async () => {
      const hayTexto = formMailing.asunto.value.trim() || formMailing.mensaje.value.trim();
      if (hayTexto) {
        const ok = await confirmar({
          titulo: "¿Reemplazar el correo que estás escribiendo?",
          mensaje: "Ya hay un borrador en la pestaña Correo.",
          aceptar: "Usar la plantilla"
        });
        if (!ok) return;
      }
      formMailing.asunto.value = p.asunto;
      formMailing.mensaje.value = p.mensaje;
      abrirTab("mailing");
      actualizarPreview();
      formMailing.mensaje.focus();
    });
    cont.appendChild(b);
  });
}

let inicioClubProgramado = false;
function renderInicio() {
  if (inicioClubProgramado) return;
  inicioClubProgramado = true;
  requestAnimationFrame(() => {
    inicioClubProgramado = false;
    if (!club()) return;
    pintarPlantillas();
    pintarSemestre();
    pintarInicioRuta();
    pintarInicioActividad();
    pintarInicioRecursos();
    pintarInicioPendientes();
    pintarInicioReserva();
    pintarInicioCaja();
    pintarInicioRecientes();
  });
}

function iniciales(nombre) {
  const p = String(nombre || "?").trim().split(/\s+/);
  return ((p[0] || "?")[0] + (p[1] ? p[1][0] : "")).toUpperCase();
}

function pintarInicioPendientes() {
  const cont = $("inicio-pendientes");
  const p = pendientes().sort(porFechaDesc);
  $("inicio-pend-meta").textContent = p.length ? `${p.length} ${p.length === 1 ? "pendiente" : "pendientes"}` : "";
  if (!p.length) {
    cont.innerHTML = '<div class="bandeja-vacia"><span class="bandeja-vacia__check" aria-hidden="true">✓</span><div><strong>Todo al día.</strong><br>Nadie está esperando respuesta.</div></div>';
    return;
  }
  cont.innerHTML = "";
  p.slice(0, 5).forEach((s) => {
    const item = document.createElement("div");
    item.className = "persona-fila";
    item.innerHTML = `
      <span class="persona-fila__avatar" aria-hidden="true">${esc(iniciales(s.nombre || s.email))}</span>
      <div class="persona-fila__texto">
        <strong>${esc(s.nombre || s.email)}</strong>
        <span>${esc([s.email, s.mensaje ? "«" + s.mensaje + "»" : ""].filter(Boolean).join(" · "))}</span>
      </div>
      <div class="persona-fila__acciones">
        <button class="boton-icono" type="button" data-accion="rechazar" aria-label="Rechazar a ${esc(s.nombre || s.email)}"><svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8"/></svg></button>
        <button class="boton-negro" type="button" data-accion="aceptar">Aceptar</button>
      </div>`;
    item.querySelector('[data-accion="aceptar"]').addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await cambiarEstado(s.id, "aprobado");
      avisar(`${s.nombre || s.email} ya es parte del club.`, "ok");
    });
    item.querySelector('[data-accion="rechazar"]').addEventListener("click", async () => {
      const ok = await confirmar({ titulo: `¿Rechazar a ${s.nombre || s.email}?`, mensaje: "Queda en el historial y la puedes reincorporar después.", aceptar: "Rechazar", peligro: true });
      if (ok) cambiarEstado(s.id, "rechazado");
    });
    cont.appendChild(item);
  });
  if (p.length > 5) {
    const mas = document.createElement("button");
    mas.type = "button";
    mas.className = "btn-link";
    mas.style.marginTop = "10px";
    mas.textContent = `Ver las ${p.length} solicitudes →`;
    mas.addEventListener("click", () => abrirTab("solicitudes"));
    cont.appendChild(mas);
  }
}

function pintarInicioReserva() {
  const cont = $("inicio-reserva");
  const hoy = hoyISO();
  const proximas = solicitudesEspacio
    .filter((s) => (s.estado === "aprobado" || s.estado === "pendiente") && (s.fecha || "") >= hoy)
    .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.horaInicio || "").localeCompare(b.horaInicio || ""));
  const r = proximas[0];
  if (!r) {
    cont.innerHTML = `
      <p class="tarjeta__eyebrow">Próxima reserva de espacio</p>
      <p class="reserva__vacia">No hay espacios reservados próximamente.</p>
      <button class="btn btn--ghost btn--sm" type="button" id="inicio-pedir-espacio">Solicitar un espacio</button>`;
    $("inicio-pedir-espacio").addEventListener("click", () => abrirModalEspacio());
    return;
  }
  const [a, m, d] = r.fecha.split("-").map(Number);
  const mes = new Date(a, m - 1, d).toLocaleDateString("es-CL", { month: "short" }).replace(".", "").toUpperCase();
  cont.innerHTML = `
    <p class="tarjeta__eyebrow">Próxima reserva de espacio ${r.estado === "pendiente" ? '<span class="chip-tipo chip-tipo--espacio">por aprobar</span>' : ""}</p>
    <div class="reserva">
      <div class="bloque-fecha"><span class="bloque-fecha__dia">${d}</span><span class="bloque-fecha__mes">${esc(mes)}</span></div>
      <div>
        <div class="reserva__titulo">${esc(r.motivo || r.espacioNombre)}</div>
        <div class="reserva__detalle">${esc(r.espacioNombre)} · ${esc(r.horaInicio)} a ${esc(r.horaFin)}${r.asistentes ? ` · ${esc(r.asistentes)} personas` : ""}</div>
      </div>
    </div>
    <div class="fila-botones" style="margin-top:16px">
      <button class="btn btn--ghost btn--sm" type="button" id="inicio-correo-reserva">Avisar a los miembros</button>
      <button class="btn btn--ghost btn--sm" type="button" id="inicio-ver-espacios">${proximas.length > 1 ? `Ver las ${proximas.length} reservas` : "Ver espacios"}</button>
    </div>`;
  $("inicio-ver-espacios").addEventListener("click", () => abrirTab("espacios"));
  $("inicio-correo-reserva").addEventListener("click", () => {
    formMailing.asunto.value = `Nos vemos el ${fechaLarga(r.fecha).replace(/ de \d{4}$/, "")}`;
    formMailing.mensaje.value = `Les recordamos nuestra próxima actividad${r.motivo ? ": " + r.motivo : ""}.\n\nDía: ${fechaLarga(r.fecha)}\nHora: ${r.horaInicio} a ${r.horaFin}\nLugar: ${r.espacioNombre}\n\n¡Los esperamos!`;
    abrirTab("mailing");
    actualizarPreview();
    formMailing.mensaje.focus();
  });
}

function pintarInicioCaja() {
  const ingresos = movimientos.filter((m) => m.tipo === "ingreso").reduce((t, m) => t + (Number(m.monto) || 0), 0);
  const egresos = movimientos.filter((m) => m.tipo === "egreso").reduce((t, m) => t + (Number(m.monto) || 0), 0);
  const saldo = ingresos - egresos;
  const ultimos = movimientosOrdenados().slice(0, 3);
  $("inicio-caja").innerHTML = `
    <div class="caja__saldo ${saldo < 0 ? "monto-egreso" : ""}">${formatoCLP(saldo)}</div>
    <div class="tarjeta__nota" style="margin:2px 0 10px">Saldo actual</div>
    ${ultimos.length
      ? `<ul class="lista-simple">${ultimos.map((m) => `
          <li><span>${esc(m.concepto)}<small>${esc(fechaCorta(m.fecha))}</small></span>
          <strong class="${m.tipo === "egreso" ? "monto-egreso" : "monto-ingreso"}">${m.tipo === "egreso" ? "−" : "+"}${formatoCLP(m.monto)}</strong></li>`).join("")}</ul>`
      : '<p class="tarjeta__nota">Todavía no hay movimientos. Regístralos en la pestaña Caja.</p>'}`;
}

function pintarInicioRecientes() {
  const lista = solicitudes.filter((s) => s.estado === "aprobado").sort(porFechaDesc).slice(0, 5);
  $("inicio-recientes").innerHTML = lista.length
    ? lista.map((s) => `<li><span><span class="persona-mini" aria-hidden="true">${esc(iniciales(s.nombre || s.email))}</span>${esc(s.nombre || s.email)}</span><small>${esc(fechaTexto(s.fecha).split(",")[0] || "")}</small></li>`).join("")
    : '<li class="lista-simple__vacio">Aún no hay miembros.</li>';
}


/* ============================================================
   ACTIVIDADES — se publican en la portada y se toma asistencia con QR
   ============================================================ */
const formAct = $("form-actividad");

function abrirFormActividad(a = null) {
  formAct.reset();
  formAct.id.value = a ? a.id : "";
  $("titulo-form-actividad").textContent = a ? "Editar actividad" : "Nueva actividad";
  if (a) {
    ["titulo", "fecha", "horaInicio", "horaFin", "lugar", "descripcion"].forEach((k) => { formAct[k].value = a[k] || ""; });
  } else {
    formAct.fecha.value = hoyISO();
  }
  mostrarEstado(formAct.querySelector("[data-estado]"), "");
  formAct.style.display = "flex";
  abrirTab("actividades");
  formAct.scrollIntoView({ behavior: "smooth", block: "start" });
  formAct.titulo.focus({ preventScroll: true });
}
function cerrarFormActividad() {
  formAct.reset();
  formAct.style.display = "none";
}
$("btn-nueva-actividad").addEventListener("click", () => abrirFormActividad());
$("btn-cancelar-actividad").addEventListener("click", cerrarFormActividad);

formAct.addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = club();
  const estado = formAct.querySelector("[data-estado]");
  const btn = formAct.querySelector('button[type="submit"]');
  if (!c || btn.disabled) return;
  const d = Object.fromEntries(new FormData(formAct).entries());
  const datos = {
    titulo: (d.titulo || "").trim(),
    fecha: d.fecha,
    horaInicio: d.horaInicio,
    horaFin: d.horaFin || "",
    lugar: (d.lugar || "").trim(),
    descripcion: (d.descripcion || "").trim()
  };
  if (datos.horaFin && datos.horaFin <= datos.horaInicio) {
    mostrarEstado(estado, "La hora de término debe ser después de la de inicio.", "error");
    return;
  }
  btn.disabled = true;
  try {
    if (d.id) {
      await updateDoc(doc(db, "actividades", d.id), datos);
      avisar("Actividad actualizada.", "ok");
    } else {
      await addDoc(collection(db, "actividades"), {
        ...datos,
        clubId: c.id,
        clubNombre: c.nombre,
        ...(c.esPrueba ? { esPrueba: true } : {}),
        asistenciaAbierta: false,
        asistentesCount: 0,
        creadoPor: emailUsuario,
        creado: serverTimestamp()
      });
      avisar(datos.fecha >= hoyISO() ? "Actividad publicada. Ya aparece en la portada del sitio." : "Actividad registrada.", "ok");
    }
    cerrarFormActividad();
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "No se pudo guardar la actividad." + (err.code === "permission-denied" ? " Falta actualizar las reglas de Firestore." : ""), "error");
  } finally {
    btn.disabled = false;
  }
});

function textoHorario(a) {
  return [a.horaFin ? `${a.horaInicio} a ${a.horaFin}` : a.horaInicio, a.lugar].filter(Boolean).join(" · ");
}

function itemActividad(a, pasada) {
  const f = partesFecha(a.fecha);
  const item = document.createElement("div");
  item.className = "actividad-item" + (pasada ? " actividad-item--pasada" : "");
  const n = Number(a.asistentesCount) || 0;
  item.innerHTML = `
    <div class="bloque-fecha bloque-fecha--claro"><span class="bloque-fecha__dia">${esc(f.dia)}</span><span class="bloque-fecha__mes">${esc(f.mes)}</span></div>
    <div class="actividad-item__texto">
      <strong>${esc(a.titulo)}</strong>
      <span>${esc(f.diaSemana)} · ${esc(textoHorario(a))}</span>
      ${n ? `<span class="actividad-item__asistencia">${n} ${n === 1 ? "asistente" : "asistentes"} con QR</span>` : ""}
    </div>
    <div class="actividad-item__acciones">
      <button class="boton-negro" type="button" data-accion="qr">${a.asistenciaAbierta ? "Ver QR" : (pasada ? "Asistencia" : "Tomar asistencia")}</button>
      <button class="boton-suave" type="button" data-accion="editar">Editar</button>
      <button class="boton-icono" type="button" data-accion="borrar" aria-label="Borrar ${esc(a.titulo)}"><svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8"/></svg></button>
    </div>`;
  item.querySelector('[data-accion="qr"]').addEventListener("click", () => abrirAsistencia(a));
  item.querySelector('[data-accion="editar"]').addEventListener("click", () => abrirFormActividad(a));
  item.querySelector('[data-accion="borrar"]').addEventListener("click", async () => {
    const ok = await confirmar({
      titulo: `¿Borrar «${a.titulo}»?`,
      mensaje: "Deja de aparecer en el sitio. Las asistencias registradas se pierden.",
      aceptar: "Borrar",
      peligro: true
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, "actividades", a.id));
      avisar("Actividad borrada.", "ok");
    } catch (err) {
      console.error(err);
      avisar("No se pudo borrar la actividad.", "error");
    }
  });
  return item;
}

function renderActividades() {
  const hoy = hoyISO();
  const orden = (a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.horaInicio || "").localeCompare(b.horaInicio || "");
  const prox = actividades.filter((a) => (a.fecha || "") >= hoy).sort(orden);
  const pas = actividades.filter((a) => (a.fecha || "") < hoy).sort(orden).reverse();
  const cP = $("lista-actividades-proximas");
  const cH = $("lista-actividades-pasadas");
  cP.innerHTML = prox.length ? "" : '<p class="ayuda">No hay actividades próximas. Crea una con «+ Nueva actividad».</p>';
  cH.innerHTML = pas.length ? "" : '<p class="ayuda">Todavía no hay actividades realizadas.</p>';
  prox.forEach((a) => cP.appendChild(itemActividad(a, false)));
  pas.slice(0, 20).forEach((a) => cH.appendChild(itemActividad(a, true)));
}

/* —— asistencia con QR —— */
const dialogoQr = $("dialogo-qr");
let qrActividad = null;
let qrUrl = "";
let unsubQr = null;
let presentes = [];

async function abrirAsistencia(a) {
  const codigo = codigoAleatorio();
  try {
    await setDoc(doc(db, "actividades", a.id, "privado", "qr"), { codigo, abierto: serverTimestamp() });
    await updateDoc(doc(db, "actividades", a.id), { asistenciaAbierta: true });
  } catch (err) {
    console.error(err);
    avisar("No se pudo abrir la asistencia." + (err.code === "permission-denied" ? " Falta actualizar las reglas de Firestore." : ""), "error");
    return;
  }
  qrActividad = a;
  qrUrl = new URL(`asistencia.html?a=${encodeURIComponent(a.id)}&c=${codigo}`, location.href).href;
  const f = partesFecha(a.fecha);
  $("qr-titulo").textContent = a.titulo;
  $("qr-fecha").textContent = `${f.diaSemana} ${f.dia} · ${textoHorario(a)}`;
  const caja = $("qr-caja");
  caja.innerHTML = "";
  if (window.qrcode) {
    const qr = window.qrcode(0, "M");
    qr.addData(qrUrl);
    qr.make();
    caja.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
  } else {
    caja.innerHTML = `<p class="qr__sin-libreria">No se pudo dibujar el QR. Comparte este link:<br><a href="${esc(qrUrl)}" target="_blank" rel="noopener">${esc(qrUrl)}</a></p>`;
  }
  presentes = [];
  pintarPresentes();
  if (unsubQr) unsubQr();
  unsubQr = onSnapshot(collection(db, "actividades", a.id, "asistencias"), (snap) => {
    presentes = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((x, y) => (x.fecha && x.fecha.toMillis ? x.fecha.toMillis() : 0) - (y.fecha && y.fecha.toMillis ? y.fecha.toMillis() : 0));
    pintarPresentes();
    const actual = actividades.find((x) => x.id === a.id);
    if (actual && (Number(actual.asistentesCount) || 0) !== presentes.length) {
      updateDoc(doc(db, "actividades", a.id), { asistentesCount: presentes.length }).catch((err) => console.error(err));
    }
  }, (err) => console.error("asistencias:", err));
  dialogoQr.showModal();
}

function pintarPresentes() {
  $("qr-cuenta").textContent = presentes.length;
  $("qr-lista").innerHTML = presentes.length
    ? presentes.slice().reverse().map((p) => `<li><strong>${esc(p.nombre || p.email)}</strong><span>${esc(p.email || "")}</span></li>`).join("")
    : '<li class="qr__vacio">Todavía nadie. Los nombres aparecen aquí apenas escanean.</li>';
}

async function terminarAsistencia() {
  const a = qrActividad;
  if (!a) return;
  qrActividad = null;
  if (unsubQr) { unsubQr(); unsubQr = null; }
  try {
    await updateDoc(doc(db, "actividades", a.id), { asistenciaAbierta: false, asistentesCount: presentes.length });
    avisar(`Asistencia cerrada: ${presentes.length} ${presentes.length === 1 ? "presente" : "presentes"}.`, "ok");
  } catch (err) {
    console.error(err);
  }
}
$("qr-cerrar").addEventListener("click", () => dialogoQr.close());
dialogoQr.addEventListener("close", terminarAsistencia);
$("qr-copiar").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(qrUrl);
    avisar("Link de asistencia copiado. Sirve mientras la asistencia esté abierta.", "ok");
  } catch {
    avisar("No se pudo copiar el link.", "error");
  }
});
$("qr-excel").addEventListener("click", () => {
  if (!window.XLSX) { avisar("No se pudo cargar la librería de Excel.", "error"); return; }
  if (!presentes.length || !qrActividad) { avisar("Todavía no hay asistentes.", "error"); return; }
  const filas = presentes.map((p) => ({
    "Nombre": p.nombre || "",
    "Correo": p.email || "",
    "Hora": p.fecha && p.fecha.toDate ? p.fecha.toDate().toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" }) : ""
  }));
  const hoja = XLSX.utils.json_to_sheet(filas);
  hoja["!cols"] = [{ wch: 32 }, { wch: 34 }, { wch: 10 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, hoja, "Asistencia");
  XLSX.writeFile(wb, `asistencia-${nombreArchivo(qrActividad.titulo)}-${qrActividad.fecha}.xlsx`);
});

/* ============================================================
   INICIO: ruta, próxima actividad, semestre y recursos
   ============================================================ */
function pintarInicioRuta() {
  const c = club();
  const hitos = hitosDeClub(c, miembros().length, actividades);
  const hechos = hitos.filter((h) => h.ok).length;
  const siguiente = hitos.find((h) => !h.ok);
  $("inicio-ruta").innerHTML = `
    <div class="tarjeta__cabeza">
      <h2>Ruta del club</h2>
      <span class="tarjeta__meta">${hechos} de ${hitos.length} hitos</span>
    </div>
    <div class="ruta">
      ${hitos.map((h, i) => `
        <div class="ruta__hito ${h.ok ? "ruta__hito--ok" : ""}">
          <span class="ruta__marca" aria-hidden="true">${h.ok ? "✓" : i + 1}</span>
          <strong>${esc(h.titulo)}</strong>
          <span class="visualmente-oculto">${h.ok ? "logrado" : "pendiente"}</span>
          ${h.ok ? "" : `<span class="ruta__ayuda">${esc(h.ayuda)}</span>`}
        </div>`).join("")}
    </div>
    ${siguiente ? `<p class="tarjeta__nota">Siguiente paso: <strong>${esc(siguiente.titulo.toLowerCase())}</strong>. ${esc(siguiente.ayuda)}</p>` : '<p class="tarjeta__nota"><strong>¡Ruta completa!</strong> El club tiene todo lo necesario para crecer.</p>'}`;
}

function pintarInicioActividad() {
  const cont = $("inicio-actividad");
  const hoy = hoyISO();
  const prox = actividades
    .filter((a) => (a.fecha || "") >= hoy)
    .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.horaInicio || "").localeCompare(b.horaInicio || ""));
  const a = prox[0];
  if (!a) {
    cont.innerHTML = `
      <p class="tarjeta__eyebrow">Próxima actividad</p>
      <p class="reserva__vacia">No hay actividades publicadas. Lo que publiques aparece en la portada del sitio.</p>
      <button class="btn btn--primary btn--sm" type="button" id="inicio-crear-actividad">+ Nueva actividad</button>`;
    $("inicio-crear-actividad").addEventListener("click", () => abrirFormActividad());
    return;
  }
  const f = partesFecha(a.fecha);
  const esHoy = a.fecha === hoy;
  cont.innerHTML = `
    <p class="tarjeta__eyebrow">${esHoy ? "Hoy" : "Próxima actividad"}</p>
    <div class="reserva">
      <div class="bloque-fecha"><span class="bloque-fecha__dia">${esc(f.dia)}</span><span class="bloque-fecha__mes">${esc(f.mes)}</span></div>
      <div>
        <div class="reserva__titulo">${esc(a.titulo)}</div>
        <div class="reserva__detalle">${esc(f.diaSemana)} · ${esc(textoHorario(a))}</div>
      </div>
    </div>
    <div class="fila-botones" style="margin-top:16px">
      <button class="btn btn--primary btn--sm" type="button" id="inicio-qr">${a.asistenciaAbierta ? "Ver QR de asistencia" : "Abrir asistencia QR"}</button>
      <button class="btn btn--ghost btn--sm" type="button" id="inicio-avisar-actividad">Avisar a los miembros</button>
    </div>`;
  $("inicio-qr").addEventListener("click", () => abrirAsistencia(a));
  $("inicio-avisar-actividad").addEventListener("click", () => {
    formMailing.asunto.value = `${a.titulo} · ${f.diaSemana} ${f.dia}`;
    formMailing.mensaje.value = `Les recordamos nuestra próxima actividad: ${a.titulo}.\n\nDía: ${fechaLarga(a.fecha)}\nHora: ${a.horaFin ? a.horaInicio + " a " + a.horaFin : a.horaInicio}${a.lugar ? "\nLugar: " + a.lugar : ""}${a.descripcion ? "\n\n" + a.descripcion : ""}\n\n¡Los esperamos!`;
    abrirTab("mailing");
    actualizarPreview();
    formMailing.mensaje.focus();
  });
}

function pintarSemestre() {
  const c = club();
  const sem = semestreActual();
  const pendiente = c.semestreConfirmado !== sem && !c.esPrueba;
  $("aviso-semestre").hidden = !pendiente;
  if (pendiente) $("semestre-titulo").textContent = `¿El club sigue activo este ${nombreSemestre(sem)}?`;
}
$("btn-confirmar-semestre").addEventListener("click", async (e) => {
  const c = club();
  if (!c) return;
  e.currentTarget.disabled = true;
  try {
    await updateDoc(doc(db, "clubes", c.id), { semestreConfirmado: semestreActual() });
    avisar("¡Gracias! Quedó confirmado que el club sigue activo.", "ok");
  } catch (err) {
    console.error(err);
    avisar("No se pudo confirmar." + (err.code === "permission-denied" ? " Falta actualizar las reglas de Firestore." : ""), "error");
  } finally {
    e.currentTarget.disabled = false;
  }
});

function pintarInicioRecursos() {
  const cont = $("inicio-recursos");
  const lista = recursos.filter((r) => r && r.url);
  cont.hidden = lista.length === 0;
  if (!lista.length) return;
  cont.innerHTML = `
    <div class="tarjeta__cabeza"><h2>Recursos de la DAE</h2></div>
    <ul class="lista-simple">
      ${lista.map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.titulo || r.url)}</a><span aria-hidden="true">↗</span></li>`).join("")}
    </ul>`;
}

function pintarOpcionesColor(c) {
  const actual = c.color && PALETA_CATEGORIAS.includes(c.color) ? c.color : "";
  const auto = colorParaCategoria(c.categoria);
  const opciones = [{ valor: "", color: auto, nombre: "Automático" }, ...PALETA_CATEGORIAS.map((h) => ({ valor: h, color: h, nombre: h }))];
  $("opciones-color").innerHTML = opciones.map((o, i) => `
    <label class="muestra-color ${o.valor === "" ? "muestra-color--auto" : ""}" title="${esc(o.nombre)}">
      <input type="radio" name="color" value="${esc(o.valor)}" ${o.valor === actual ? "checked" : ""} />
      <span class="muestra-color__punto" style="background:${o.color}"></span>
      ${o.valor === "" ? '<span class="muestra-color__texto">Automático</span>' : `<span class="visualmente-oculto">Color ${i}</span>`}
    </label>`).join("");
}

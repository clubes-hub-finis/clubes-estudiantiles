import {
  db,
  auth,
  collection,
  addDoc,
  onSnapshot,
  doc,
  updateDoc,
  deleteDoc,
  setDoc,
  query,
  orderBy,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  esEmailAdmin,
  signInWithPopup,
  sendPasswordResetEmail,
  googleProvider,
  serverTimestamp
} from "./firebase-config.js";
import {
  esc,
  fechaTexto,
  fechaLarga,
  mostrarEstado,
  redimensionarImagen,
  llamarAppsScript
} from "./comun.js";

/* ============================================================
   ESTADO GLOBAL
   ============================================================ */
let clubesActuales = [];
let ultimasSolicitudes = [];
let camposActuales = [];
let espaciosActuales = [];
let solicitudesEspacio = [];
let filtroSolEspacio = "pendiente";
let clubesCargados = false;
let solicitudesCargadas = false;
let reparacionHecha = false;
let listenersIniciados = false;

const $ = (id) => document.getElementById(id);

function abrirPanelClub(clubId) {
  window.open(`panel-club.html?club=${encodeURIComponent(clubId)}`, "_blank");
}

/* ============================================================
   LOGIN — Google o email/contraseña
   ============================================================ */
const loginPanel = $("login-panel");
const adminPanel = $("admin-panel-completo");
const formLogin = $("form-login");
const estadoLogin = formLogin.querySelector("[data-estado]");

formLogin.addEventListener("submit", async (e) => {
  e.preventDefault();
  const datos = Object.fromEntries(new FormData(formLogin).entries());
  mostrarEstado(estadoLogin, "Ingresando…");
  try {
    await signInWithEmailAndPassword(auth, datos.email, datos.password);
  } catch {
    mostrarEstado(estadoLogin, "Email o contraseña incorrectos.", "error");
  }
});

$("btn-login-google").addEventListener("click", async () => {
  mostrarEstado(estadoLogin, "Abriendo Google…");
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    console.error(err);
    const mensajes = {
      "auth/unauthorized-domain": "Este dominio no está autorizado en Firebase (Authentication → Configuración → Dominios autorizados).",
      "auth/operation-not-allowed": "El inicio con Google no está habilitado en Firebase (Authentication → Método de acceso).",
      "auth/popup-blocked": "El navegador bloqueó la ventana de Google. Permite ventanas emergentes e intenta de nuevo.",
      "auth/popup-closed-by-user": "Cerraste la ventana de Google antes de terminar."
    };
    mostrarEstado(estadoLogin, mensajes[err.code] || "No se pudo entrar con Google.", "error");
  }
});

$("btn-olvide").addEventListener("click", async () => {
  const email = formLogin.email.value.trim();
  if (!email) {
    mostrarEstado(estadoLogin, "Escribe tu email arriba y vuelve a apretar.", "error");
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    mostrarEstado(estadoLogin, "Si esa cuenta existe, te llegó un correo para crear una contraseña nueva (revisa spam).", "ok");
  } catch (err) {
    console.error(err);
    mostrarEstado(estadoLogin, "No se pudo enviar el correo de recuperación.", "error");
  }
});

$("btn-logout").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  if (user && !esEmailAdmin(user.email)) {
    // no es admin: si es encargado, debe entrar por su panel
    await signOut(auth);
    mostrarEstado(estadoLogin, "Esta cuenta no tiene acceso al panel de administración. Si eres encargado de un club, entra desde \"Ingresar\" en el sitio.", "error");
    return;
  }
  if (user) {
    loginPanel.style.display = "none";
    adminPanel.style.display = "block";
    $("usuario-actual").textContent = user.displayName || user.email;
    if (!listenersIniciados) {
      listenersIniciados = true;
      cargarClubes();
      cargarSolicitudes();
      cargarCampos();
      cargarEspacios();
      cargarSolicitudesEspacio();
      cargarPortada();
    }
  } else {
    loginPanel.style.display = "block";
    adminPanel.style.display = "none";
  }
});

/* ============================================================
   TABS
   ============================================================ */
function abrirTab(nombre) {
  document.querySelectorAll(".admin-tabs [data-tab]").forEach((b) => b.classList.toggle("activo", b.dataset.tab === nombre));
  document.querySelectorAll(".admin-panel").forEach((p) => p.classList.toggle("activo", p.id === "tab-" + nombre));
}
document.querySelectorAll(".admin-tabs [data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => abrirTab(btn.dataset.tab));
});

/* ============================================================
   REPARACIÓN DE DATOS ANTIGUOS (se ejecuta sola, una vez)
   - inscripciones viejas sin clubId -> se les asigna por nombre del club
   - correos de encargado con mayúsculas/espacios -> se normalizan
   Así el encargado puede ver sus inscripciones antiguas en su panel.
   ============================================================ */
async function repararDatosAntiguos() {
  if (reparacionHecha || !clubesCargados || !solicitudesCargadas) return;
  reparacionHecha = true;
  const ops = [];
  ultimasSolicitudes.forEach((s) => {
    if (s.tipo === "inscripcion" && !s.clubId && s.club) {
      const c = clubesActuales.find((x) => x.nombre === s.club);
      if (c) ops.push(updateDoc(doc(db, "solicitudes", s.id), { clubId: c.id }));
    }
  });
  clubesActuales.forEach((c) => {
    const limpio = (c.encargadoEmail || "").trim().toLowerCase();
    if (c.encargadoEmail && c.encargadoEmail !== limpio) {
      ops.push(updateDoc(doc(db, "clubes", c.id), { encargadoEmail: limpio }));
    }
  });
  if (ops.length) {
    const r = await Promise.allSettled(ops);
    console.info(`Reparación de datos: ${r.filter((x) => x.status === "fulfilled").length}/${ops.length} documentos actualizados.`);
  }
}

/* ============================================================
   CLUBES — crear / editar / borrar
   ============================================================ */
const formClub = $("form-club");
const listaClubes = $("lista-clubes");
const btnCancelarEdicion = $("btn-cancelar-edicion");
const inputImagenClub = $("input-imagen-club");
const previewImagenClub = $("preview-imagen-club");

inputImagenClub.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const dataUrl = await redimensionarImagen(file);
  formClub.imagenUrl.value = dataUrl;
  previewImagenClub.src = dataUrl;
  previewImagenClub.style.display = "block";
});

// form.reset() NO limpia los <input type="hidden">, por eso se limpian a mano
function limpiarFormClub() {
  formClub.reset();
  formClub.id.value = "";
  formClub.imagenUrl.value = "";
  inputImagenClub.value = "";
  previewImagenClub.style.display = "none";
  btnCancelarEdicion.style.display = "none";
}

function cargarClubes() {
  onSnapshot(query(collection(db, "clubes"), orderBy("nombre")), (snapshot) => {
    clubesActuales = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    clubesCargados = true;
    renderListaClubes();
    renderSelectorEncargado();
    renderZonaPruebas();
    repararDatosAntiguos();
  });
}

function solicitudesDeClub(club) {
  return ultimasSolicitudes.filter(
    (s) => s.tipo === "inscripcion" && (s.clubId ? s.clubId === club.id : s.club === club.nombre)
  );
}
function miembrosDeClub(club) {
  return solicitudesDeClub(club).filter((s) => s.estado === "aprobado");
}
function pendientesDeClub(club) {
  return solicitudesDeClub(club).filter((s) => s.estado === "pendiente");
}

function renderListaClubes() {
  listaClubes.innerHTML = "";
  if (clubesActuales.length === 0) {
    listaClubes.innerHTML = '<p class="ayuda">Todavía no hay clubes.</p>';
    return;
  }
  clubesActuales.forEach((club) => {
    const nMiembros = miembrosDeClub(club).length;
    const nPend = pendientesDeClub(club).length;
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div>
        <strong>${esc(club.nombre)}</strong>
        ${club.categoria ? ` — <span style="color:var(--text-dim)">${esc(club.categoria)}</span>` : ""}
        ${club.inscripcionesCerradas ? ` <span class="etiqueta-estado estado-rechazado">inscripciones cerradas</span>` : ""}
        ${club.esPrueba ? ` <span class="etiqueta-estado estado-pendiente">prueba · oculto</span>` : ""}
        <p style="color:var(--text-dim); font-size:0.88rem; margin-top:6px;">${esc(club.descripcion)}</p>
        <p style="color:var(--text-dim); font-size:0.82rem; margin-top:6px;">
          ${nMiembros} ${nMiembros === 1 ? "miembro" : "miembros"}${nPend ? ` · ${nPend} pendientes` : ""}
          ${club.encargadoNombre ? " · Encargado: " + esc(club.encargadoNombre) : ""}
          ${club.encargadoEmail ? " · " + esc(club.encargadoEmail) : ' · <span style="color:var(--sec-rubine)">sin correo de encargado</span>'}
        </p>
      </div>
      <div class="item-admin__acciones">
        <button class="btn-ver-encargado" type="button">Ver como encargado</button>
        <button class="btn-editar" type="button">Editar</button>
        <button class="btn-borrar" type="button">Borrar</button>
      </div>
    `;
    item.querySelector(".btn-ver-encargado").addEventListener("click", () => abrirPanelClub(club.id));
    item.querySelector(".btn-editar").addEventListener("click", () => cargarClubEnFormulario(club));
    item.querySelector(".btn-borrar").addEventListener("click", async () => {
      if (confirm(`¿Borrar el club "${club.nombre}"? Sus inscripciones quedan guardadas, pero el club deja de existir.`)) {
        await deleteDoc(doc(db, "clubes", club.id));
      }
    });
    listaClubes.appendChild(item);
  });
}

function cargarClubEnFormulario(club) {
  formClub.id.value = club.id;
  formClub.nombre.value = club.nombre || "";
  formClub.categoria.value = club.categoria || "";
  formClub.encargadoNombre.value = club.encargadoNombre || "";
  formClub.encargadoEmail.value = club.encargadoEmail || "";
  formClub.imagenUrl.value = club.imagenUrl || "";
  formClub.descripcion.value = club.descripcion || "";
  formClub.whatsapp.value = club.whatsapp || "";
  formClub.otroLink.value = club.otroLink || "";
  formClub.otroLinkLabel.value = club.otroLinkLabel || "";
  inputImagenClub.value = "";
  if (club.imagenUrl) {
    previewImagenClub.src = club.imagenUrl;
    previewImagenClub.style.display = "block";
  } else {
    previewImagenClub.style.display = "none";
  }
  btnCancelarEdicion.style.display = "inline-flex";
  abrirTab("clubes");
  formClub.scrollIntoView({ behavior: "smooth" });
}

btnCancelarEdicion.addEventListener("click", limpiarFormClub);

formClub.addEventListener("submit", async (e) => {
  e.preventDefault();
  const estadoEl = formClub.querySelector("[data-estado]");
  const btn = formClub.querySelector('button[type="submit"]');
  if (btn.disabled) return;
  const datos = Object.fromEntries(new FormData(formClub).entries());
  const id = datos.id;
  delete datos.id;
  // el correo se guarda limpio y en minúsculas: así calza con la cuenta de Google y con las reglas
  datos.encargadoEmail = (datos.encargadoEmail || "").trim().toLowerCase();
  datos.nombre = (datos.nombre || "").trim();

  btn.disabled = true;
  try {
    if (id) {
      const anterior = clubesActuales.find((c) => c.id === id);
      await updateDoc(doc(db, "clubes", id), datos);
      // si cambió el nombre, se actualiza el nombre guardado en sus inscripciones
      if (anterior && anterior.nombre !== datos.nombre) {
        await Promise.allSettled(
          ultimasSolicitudes
            .filter((s) => s.tipo === "inscripcion" && s.clubId === id)
            .map((s) => updateDoc(doc(db, "solicitudes", s.id), { club: datos.nombre }))
        );
      }
    } else {
      await addDoc(collection(db, "clubes"), datos);
    }
    mostrarEstado(estadoEl, "Guardado.", "ok");
    limpiarFormClub();
  } catch (err) {
    console.error(err);
    mostrarEstado(estadoEl, "Error al guardar.", "error");
  } finally {
    btn.disabled = false;
  }
});

/* ============================================================
   VISTA ENCARGADO — abre el panel real del club (espejo)
   ============================================================ */
const selectClubEncargado = $("select-club-encargado");
function renderSelectorEncargado() {
  const actual = selectClubEncargado.value;
  selectClubEncargado.innerHTML = clubesActuales.length
    ? clubesActuales.map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}${c.esPrueba ? " (prueba)" : ""}</option>`).join("")
    : '<option value="">No hay clubes</option>';
  if (actual && clubesActuales.some((c) => c.id === actual)) selectClubEncargado.value = actual;
}
$("btn-abrir-panel").addEventListener("click", () => {
  if (selectClubEncargado.value) abrirPanelClub(selectClubEncargado.value);
});

/* ============================================================
   SOLICITUDES — propuestas e incorporaciones
   ============================================================ */
const listaPropuestas = $("lista-propuestas");
const listaIncorporaciones = $("lista-incorporaciones");

function cargarSolicitudes() {
  onSnapshot(query(collection(db, "solicitudes"), orderBy("fecha", "desc")), (snapshot) => {
    ultimasSolicitudes = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    solicitudesCargadas = true;
    renderListaSolicitudes();
    renderListaClubes();
    renderZonaPruebas();
    repararDatosAntiguos();
  });
}

function cambiarEstadoSolicitud(id, estado) {
  return updateDoc(doc(db, "solicitudes", id), { estado });
}

function renderListaSolicitudes() {
  const propuestas = ultimasSolicitudes.filter((s) => s.tipo !== "inscripcion");
  const incorporaciones = ultimasSolicitudes.filter((s) => s.tipo === "inscripcion");
  pintarLista(listaPropuestas, propuestas, "Todavía no hay propuestas de nuevos clubes.");
  pintarLista(listaIncorporaciones, incorporaciones, "Todavía no hay incorporaciones.");
}

function nombreClubDe(s) {
  if (s.clubId) {
    const c = clubesActuales.find((x) => x.id === s.clubId);
    if (c) return c.nombre;
  }
  return s.club || s.nombreClub || "";
}

function pintarLista(contenedor, lista, mensajeVacio) {
  contenedor.innerHTML = "";
  if (lista.length === 0) {
    contenedor.innerHTML = `<p class="ayuda">${mensajeVacio}</p>`;
    return;
  }
  lista.forEach((s) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    const tipoTexto = s.tipo === "inscripcion" ? "Inscripción a club" : "Propuesta de nuevo club";
    const detalle = nombreClubDe(s);

    const camposRespuesta = camposActuales
      .map((campo) => {
        const valor = s[`campo_${campo.id}`];
        if (valor === undefined || valor === "") return "";
        const valorTexto = campo.tipo === "checkbox" ? (valor ? "Sí" : "No") : valor;
        return `<p style="margin-top:4px; font-size:0.88rem;"><strong>${esc(campo.etiqueta)}:</strong> ${esc(valorTexto)}</p>`;
      })
      .join("");

    item.innerHTML = `
      <div>
        <span class="etiqueta-estado estado-${esc(s.estado)}">${esc(s.estado)}</span>
        ${s.esPrueba ? ` <span class="etiqueta-estado estado-pendiente">prueba</span>` : ""}
        ${s.origen === "manual" ? ` <span class="etiqueta-estado estado-manual">manual</span>` : ""}
        <p style="margin:8px 0 4px;"><strong>${tipoTexto}</strong> ${detalle ? "— " + esc(detalle) : ""}</p>
        <p style="color:var(--text-dim); font-size:0.88rem;">
          ${esc(s.nombre)} · ${esc(s.email)} · ${esc(s.telefono)}
        </p>
        ${s.mensaje ? `<p style="margin-top:6px; font-size:0.88rem;">"${esc(s.mensaje)}"</p>` : ""}
        ${camposRespuesta}
        ${s.fecha ? `<p style="margin-top:6px; color:var(--text-dim); font-size:0.8rem;">${fechaTexto(s.fecha)}${s.agregadoPor ? " · agregado por " + esc(s.agregadoPor) : ""}</p>` : ""}
      </div>
      <div class="item-admin__acciones">
        <button class="btn-pdf" type="button">Descargar PDF</button>
        <button class="btn-aprobar" type="button">Aprobar</button>
        <button class="btn-rechazar" type="button">Rechazar</button>
      </div>
    `;
    item.querySelector(".btn-aprobar").addEventListener("click", () => cambiarEstadoSolicitud(s.id, "aprobado"));
    item.querySelector(".btn-rechazar").addEventListener("click", () => cambiarEstadoSolicitud(s.id, "rechazado"));
    item.querySelector(".btn-pdf").addEventListener("click", () => descargarPDFSolicitud(s, tipoTexto, detalle));
    contenedor.appendChild(item);
  });
}

/* ============================================================
   ESPACIOS — catálogo + solicitudes de los encargados
   ============================================================ */
const formEspacio = $("form-espacio");
const listaEspacios = $("lista-espacios");
const btnCancelarEspacio = $("btn-cancelar-espacio");

function cargarEspacios() {
  onSnapshot(collection(db, "espacios"), (snap) => {
    espaciosActuales = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"));
    renderEspacios();
  });
}

function limpiarFormEspacio() {
  formEspacio.reset();
  formEspacio.id.value = "";
  formEspacio.activo.checked = true;
  btnCancelarEspacio.style.display = "none";
}
btnCancelarEspacio.addEventListener("click", limpiarFormEspacio);

formEspacio.addEventListener("submit", async (e) => {
  e.preventDefault();
  const estado = formEspacio.querySelector("[data-estado]");
  const d = Object.fromEntries(new FormData(formEspacio).entries());
  const datos = {
    nombre: (d.nombre || "").trim(),
    ubicacion: (d.ubicacion || "").trim(),
    capacidad: Number(d.capacidad) || 0,
    descripcion: (d.descripcion || "").trim(),
    activo: formEspacio.activo.checked
  };
  try {
    if (d.id) await updateDoc(doc(db, "espacios", d.id), datos);
    else await addDoc(collection(db, "espacios"), datos);
    mostrarEstado(estado, "Espacio guardado.", "ok");
    limpiarFormEspacio();
  } catch (err) {
    console.error(err);
    mostrarEstado(estado, "No se pudo guardar el espacio.", "error");
  }
});

function renderEspacios() {
  listaEspacios.innerHTML = "";
  if (espaciosActuales.length === 0) {
    listaEspacios.innerHTML = '<p class="ayuda">Todavía no hay espacios. Agrega el primero arriba.</p>';
    return;
  }
  espaciosActuales.forEach((esp) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div>
        <strong>${esc(esp.nombre)}</strong>
        ${esp.activo === false ? ' <span class="etiqueta-estado estado-baja">no disponible</span>' : ' <span class="etiqueta-estado estado-aprobado">disponible</span>'}
        <p style="margin-top:4px; color:var(--text-dim); font-size:0.86rem;">
          ${[esp.ubicacion, esp.capacidad ? esp.capacidad + " personas" : "", esp.descripcion].filter(Boolean).map(esc).join(" · ")}
        </p>
      </div>
      <div class="item-admin__acciones">
        <button class="btn-pdf" type="button" data-accion="toggle">${esp.activo === false ? "Activar" : "Desactivar"}</button>
        <button class="btn-editar" type="button" data-accion="editar">Editar</button>
        <button class="btn-borrar" type="button" data-accion="borrar">Borrar</button>
      </div>`;
    item.querySelector('[data-accion="toggle"]').addEventListener("click", () => updateDoc(doc(db, "espacios", esp.id), { activo: esp.activo === false }));
    item.querySelector('[data-accion="editar"]').addEventListener("click", () => {
      formEspacio.id.value = esp.id;
      formEspacio.nombre.value = esp.nombre || "";
      formEspacio.ubicacion.value = esp.ubicacion || "";
      formEspacio.capacidad.value = esp.capacidad || "";
      formEspacio.descripcion.value = esp.descripcion || "";
      formEspacio.activo.checked = esp.activo !== false;
      btnCancelarEspacio.style.display = "inline-flex";
      formEspacio.scrollIntoView({ behavior: "smooth" });
    });
    item.querySelector('[data-accion="borrar"]').addEventListener("click", async () => {
      if (confirm(`¿Borrar el espacio "${esp.nombre}"? Las solicitudes antiguas se mantienen.`)) {
        await deleteDoc(doc(db, "espacios", esp.id));
      }
    });
    listaEspacios.appendChild(item);
  });
}

function cargarSolicitudesEspacio() {
  onSnapshot(collection(db, "solicitudesEspacio"), (snap) => {
    solicitudesEspacio = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.horaInicio || "").localeCompare(b.horaInicio || ""));
    renderSolicitudesEspacio();
  });
}

document.querySelectorAll("#filtro-sol-espacio [data-filtro]").forEach((b) => {
  b.addEventListener("click", () => {
    filtroSolEspacio = b.dataset.filtro;
    document.querySelectorAll("#filtro-sol-espacio [data-filtro]").forEach((x) => x.classList.toggle("activo", x === b));
    renderSolicitudesEspacio();
  });
});

function renderSolicitudesEspacio() {
  const cont = $("lista-sol-espacio");
  const nPend = solicitudesEspacio.filter((s) => s.estado === "pendiente").length;
  const tab = document.querySelector('.admin-tabs [data-tab="espacios"]');
  if (tab) tab.textContent = nPend ? `Espacios (${nPend})` : "Espacios";

  const lista = filtroSolEspacio === "todas" ? solicitudesEspacio : solicitudesEspacio.filter((s) => s.estado === filtroSolEspacio);
  cont.innerHTML = "";
  if (lista.length === 0) {
    cont.innerHTML = '<p class="ayuda">No hay solicitudes en esta categoría.</p>';
    return;
  }
  lista.forEach((s) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div>
        <span class="etiqueta-estado estado-${esc(s.estado)}">${esc(s.estado)}</span>
        <p style="margin:8px 0 4px;"><strong>${esc(s.espacioNombre)}</strong> — ${esc(s.clubNombre)}</p>
        <p style="font-size:0.9rem;">${esc(fechaLarga(s.fecha))}, ${esc(s.horaInicio)} a ${esc(s.horaFin)}${s.asistentes ? ` · ${esc(s.asistentes)} asistentes` : ""}</p>
        <p style="margin-top:4px; color:var(--text-dim); font-size:0.86rem;">${esc(s.motivo)}</p>
        <p style="margin-top:4px; color:var(--text-dim); font-size:0.8rem;">Pedido por ${esc(s.solicitanteNombre || "")} · ${esc(s.solicitanteEmail)}</p>
        ${s.comentarioAdmin ? `<p style="margin-top:6px; font-size:0.86rem;"><strong>Tu respuesta:</strong> ${esc(s.comentarioAdmin)}</p>` : ""}
      </div>
      <div class="item-admin__acciones">
        ${s.estado !== "aprobado" ? '<button class="btn-aprobar" type="button">Aprobar</button>' : ""}
        ${s.estado !== "rechazado" ? '<button class="btn-rechazar" type="button">Rechazar</button>' : ""}
        <button class="btn-borrar" type="button" data-borrar>Borrar</button>
      </div>`;
    const aprobar = item.querySelector(".btn-aprobar");
    const rechazar = item.querySelector(".btn-rechazar");
    if (aprobar) aprobar.addEventListener("click", () => responderEspacio(s, "aprobado", aprobar));
    if (rechazar) rechazar.addEventListener("click", () => responderEspacio(s, "rechazado", rechazar));
    item.querySelector("[data-borrar]").addEventListener("click", async () => {
      if (confirm("¿Borrar esta solicitud de espacio? No se avisa al encargado.")) await deleteDoc(doc(db, "solicitudesEspacio", s.id));
    });
    cont.appendChild(item);
  });
}

async function responderEspacio(s, estado, btn) {
  const comentario = prompt(
    estado === "aprobado"
      ? "Comentario para el encargado (opcional). Ej: la llave se retira en la DAE."
      : "¿Por qué no se aprueba? (opcional, le llega al encargado)",
    s.comentarioAdmin || ""
  );
  if (comentario === null) return; // canceló
  const estadoEl = $("estado-sol-espacio");
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "solicitudesEspacio", s.id), { estado, comentarioAdmin: comentario.trim(), respondido: serverTimestamp() });
    try {
      await llamarAppsScript("respuesta_espacio", {
        clubId: s.clubId,
        clubNombre: s.clubNombre,
        solicitanteEmail: s.solicitanteEmail,
        espacioNombre: s.espacioNombre,
        fecha: s.fecha,
        horaInicio: s.horaInicio,
        horaFin: s.horaFin,
        estado,
        comentario: comentario.trim()
      }, auth.currentUser);
      mostrarEstado(estadoEl, `Solicitud ${estado === "aprobado" ? "aprobada" : "rechazada"}. Se le avisó por correo a ${s.solicitanteEmail}.`, "ok");
    } catch (err) {
      console.error(err);
      mostrarEstado(estadoEl, "Se guardó la respuesta, pero no se pudo enviar el correo: " + err.message, "error");
    }
  } catch (err) {
    console.error(err);
    mostrarEstado(estadoEl, "No se pudo actualizar la solicitud.", "error");
  } finally {
    btn.disabled = false;
  }
}

/* ============================================================
   FORMULARIO "CREAR CLUB" — campos configurables
   ============================================================ */
const formCampo = $("form-campo");
const listaCampos = $("lista-campos");
const formBases = $("form-bases");
const configDocRef = doc(db, "configuracion", "formulario_club");
let basesYaCargadas = false;

function cargarCampos() {
  onSnapshot(configDocRef, (docSnap) => {
    const data = docSnap.exists() ? docSnap.data() : {};
    camposActuales = data.campos || [];
    renderListaCampos();
    renderListaSolicitudes();
    if (!basesYaCargadas) {
      formBases.bases.value = data.bases || "";
      basesYaCargadas = true;
    }
  });
}

formBases.addEventListener("submit", async (e) => {
  e.preventDefault();
  const estadoEl = formBases.querySelector("[data-estado]");
  try {
    await setDoc(configDocRef, { bases: formBases.bases.value }, { merge: true });
    mostrarEstado(estadoEl, "Bases guardadas.", "ok");
  } catch (err) {
    console.error(err);
    mostrarEstado(estadoEl, "Error al guardar.", "error");
  }
});

function renderListaCampos() {
  listaCampos.innerHTML = "";
  if (camposActuales.length === 0) {
    listaCampos.innerHTML = '<p class="ayuda">Todavía no agregaste campos extra. El formulario público solo mostrará los campos fijos (nombre, email, teléfono, nombre del club).</p>';
    return;
  }
  camposActuales.forEach((campo) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div>
        <strong>${esc(campo.etiqueta)}</strong>
        <p style="margin-top:4px; color:var(--text-dim); font-size:0.85rem;">
          Tipo: ${campo.tipo === "checkbox" ? "Checkbox (sí/no)" : "Texto"} ${campo.requerido ? "· Obligatorio" : ""}
        </p>
      </div>
      <div class="item-admin__acciones">
        <button class="btn-borrar" type="button">Borrar</button>
      </div>
    `;
    item.querySelector(".btn-borrar").addEventListener("click", async () => {
      const nuevos = camposActuales.filter((c) => c.id !== campo.id);
      await setDoc(configDocRef, { campos: nuevos }, { merge: true });
    });
    listaCampos.appendChild(item);
  });
}

formCampo.addEventListener("submit", async (e) => {
  e.preventDefault();
  const datos = Object.fromEntries(new FormData(formCampo).entries());
  const nuevoCampo = {
    id: Date.now().toString(36),
    etiqueta: datos.etiqueta,
    tipo: datos.tipo,
    requerido: !!formCampo.querySelector('[name="requerido"]').checked
  };
  await setDoc(configDocRef, { campos: [...camposActuales, nuevoCampo] }, { merge: true });
  formCampo.reset();
});

/* ============================================================
   PORTADA — foto de fondo del hero
   ============================================================ */
const inputImagenHero = $("input-imagen-hero");
const previewImagenHero = $("preview-imagen-hero");
const estadoPortada = $("estado-portada");
const aparienciaDocRef = doc(db, "configuracion", "apariencia");
let heroImagenPendiente = null;

inputImagenHero.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  heroImagenPendiente = await redimensionarImagen(file, 1600, 0.82);
  previewImagenHero.src = heroImagenPendiente;
  previewImagenHero.style.display = "block";
});

$("btn-guardar-portada").addEventListener("click", async () => {
  if (!heroImagenPendiente) {
    mostrarEstado(estadoPortada, "Primero elige una foto.", "error");
    return;
  }
  try {
    await setDoc(aparienciaDocRef, { heroImagen: heroImagenPendiente }, { merge: true });
    mostrarEstado(estadoPortada, "Portada guardada.", "ok");
  } catch (err) {
    console.error(err);
    mostrarEstado(estadoPortada, "Error al guardar.", "error");
  }
});

$("btn-quitar-portada").addEventListener("click", async () => {
  try {
    await setDoc(aparienciaDocRef, { heroImagen: "" }, { merge: true });
    heroImagenPendiente = null;
    previewImagenHero.style.display = "none";
    inputImagenHero.value = "";
    mostrarEstado(estadoPortada, "Se quitó la foto de portada.", "ok");
  } catch (err) {
    console.error(err);
    mostrarEstado(estadoPortada, "Error al quitar la foto.", "error");
  }
});

function cargarPortada() {
  onSnapshot(aparienciaDocRef, (docSnap) => {
    const data = docSnap.exists() ? docSnap.data() : {};
    if (data.heroImagen && !heroImagenPendiente) {
      previewImagenHero.src = data.heroImagen;
      previewImagenHero.style.display = "block";
    }
  });
}

/* ============================================================
   PDF de una solicitud
   ============================================================ */
function descargarPDFSolicitud(s, tipoTexto, detalle) {
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF();
  let y = 20;
  const salto = 8;
  const margen = 15;
  const anchoMax = 180;

  function linea(texto, opciones = {}) {
    pdf.setFontSize(opciones.tamano || 11);
    pdf.setFont(undefined, opciones.negrita ? "bold" : "normal");
    const partido = pdf.splitTextToSize(String(texto), anchoMax);
    if (y + salto * partido.length > 285) {
      pdf.addPage();
      y = 20;
    }
    pdf.text(partido, margen, y);
    y += salto * partido.length;
  }

  linea(tipoTexto, { tamano: 16, negrita: true });
  if (detalle) linea(detalle, { tamano: 13 });
  y += 4;
  linea(`Estado: ${s.estado}`);
  linea(`Nombre: ${s.nombre || ""}`);
  linea(`Email: ${s.email || ""}`);
  linea(`Teléfono: ${s.telefono || ""}`);
  if (s.fecha) linea(`Fecha: ${fechaTexto(s.fecha)}`);
  y += 4;

  if (s.mensaje) {
    linea("Mensaje:", { negrita: true });
    linea(s.mensaje);
    y += 4;
  }

  const camposConRespuesta = camposActuales.filter((campo) => {
    const valor = s[`campo_${campo.id}`];
    return valor !== undefined && valor !== "";
  });
  if (camposConRespuesta.length > 0) {
    linea("Respuestas adicionales:", { negrita: true });
    camposConRespuesta.forEach((campo) => {
      const valor = s[`campo_${campo.id}`];
      linea(`${campo.etiqueta}: ${campo.tipo === "checkbox" ? (valor ? "Sí" : "No") : valor}`);
    });
  }

  pdf.save(`solicitud-${(detalle || s.nombre || "sin-nombre").replace(/[^a-z0-9]/gi, "_")}.pdf`);
}

/* ============================================================
   ZONA DE PRUEBAS — club oculto para probar sin afectar lo real
   ============================================================ */
const pruebasEstado = $("pruebas-estado");
const estadoPruebas = $("estado-pruebas");
const btnPruebasCrear = $("btn-pruebas-crear");
const linkPruebasSitio = $("btn-pruebas-sitio");
const botonesPruebaClub = ["btn-pruebas-encargado", "btn-pruebas-inscripciones", "btn-pruebas-correo", "btn-pruebas-limpiar"].map($);

function clubDePruebas() {
  return clubesActuales.find((c) => c.esPrueba);
}
function avisoPruebas(texto, tipo = "ok") {
  mostrarEstado(estadoPruebas, texto, tipo);
}
// "ssoto@uft.cl" -> "ssoto+prueba1@uft.cl": distinto para el sistema, pero llega a tu misma bandeja
function emailConAlias(email, sufijo) {
  const [usuario, dominio] = String(email || "").split("@");
  return dominio ? `${usuario}+${sufijo}@${dominio}` : email;
}

function renderZonaPruebas() {
  const club = clubDePruebas();
  btnPruebasCrear.style.display = club ? "none" : "";
  linkPruebasSitio.style.display = club ? "" : "none";
  botonesPruebaClub.forEach((b) => (b.style.display = club ? "" : "none"));
  if (!club) {
    pruebasEstado.innerHTML = '<p class="ayuda" style="margin:0">Todavía no hay club de pruebas. Créalo con el botón de abajo.</p>';
    return;
  }
  const nMiembros = miembrosDeClub(club).length;
  const nPendientes = pendientesDeClub(club).length;
  pruebasEstado.innerHTML = `
    <strong>${esc(club.nombre)}</strong> <span class="etiqueta-estado estado-pendiente">prueba · oculto</span>
    <p style="color:var(--text-dim); font-size:0.85rem; margin-top:6px;">
      ${nMiembros} ${nMiembros === 1 ? "miembro" : "miembros"} · ${nPendientes} pendientes ·
      Inscripciones ${club.inscripcionesCerradas ? "pausadas" : "abiertas"} ·
      Encargado: ${esc(club.encargadoEmail || "sin email")}
    </p>
  `;
}

btnPruebasCrear.addEventListener("click", async () => {
  if (clubDePruebas()) return;
  const user = auth.currentUser;
  btnPruebasCrear.disabled = true;
  try {
    await addDoc(collection(db, "clubes"), {
      nombre: "Club de Pruebas",
      categoria: "Pruebas",
      descripcion: "Club interno para probar inscripciones y correos. No es visible en el sitio público.",
      encargadoNombre: (user && user.displayName) || "Administración",
      encargadoEmail: ((user && user.email) || "").toLowerCase(),
      imagenUrl: "",
      whatsapp: "",
      otroLink: "",
      otroLinkLabel: "",
      esPrueba: true
    });
    avisoPruebas("Club de pruebas creado. Tú quedaste como encargado.");
  } catch (err) {
    console.error(err);
    avisoPruebas("No se pudo crear el club de pruebas.", "error");
  } finally {
    btnPruebasCrear.disabled = false;
  }
});

$("btn-pruebas-encargado").addEventListener("click", () => {
  const club = clubDePruebas();
  if (club) abrirPanelClub(club.id);
});

$("btn-pruebas-inscripciones").addEventListener("click", async (e) => {
  const club = clubDePruebas();
  if (!club) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  const base = (auth.currentUser && auth.currentUser.email) || "";
  const inicio = solicitudesDeClub(club).length;
  try {
    for (let i = 1; i <= 3; i++) {
      const n = inicio + i;
      await addDoc(collection(db, "solicitudes"), {
        tipo: "inscripcion",
        club: club.nombre,
        clubId: club.id,
        nombre: `Persona de prueba ${n}`,
        email: emailConAlias(base, `prueba${n}`).toLowerCase(),
        telefono: "+56 9 0000 0000",
        mensaje: "Inscripción simulada desde la zona de pruebas.",
        estado: "pendiente",
        esPrueba: true,
        fecha: serverTimestamp()
      });
    }
    avisoPruebas('Se crearon 3 inscripciones pendientes. Apruébalas en el panel del club.');
  } catch (err) {
    console.error(err);
    avisoPruebas("No se pudieron crear las inscripciones de prueba.", "error");
  } finally {
    btn.disabled = false;
  }
});

$("btn-pruebas-correo").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const email = (auth.currentUser && auth.currentUser.email) || "";
  btn.disabled = true;
  avisoPruebas("Enviando…", "");
  try {
    await llamarAppsScript("prueba", {}, auth.currentUser);
    avisoPruebas(`Enviado. Revisa ${email} en 1–2 minutos (y spam).`);
  } catch (err) {
    console.error(err);
    avisoPruebas("Falló el correo de prueba: " + err.message + " — revisa APPS_SCRIPT_URL y que el Apps Script esté desplegado como versión nueva.", "error");
  } finally {
    btn.disabled = false;
  }
});

$("btn-pruebas-limpiar").addEventListener("click", async (e) => {
  const club = clubDePruebas();
  if (!club) return;
  const aBorrar = [...new Set([...solicitudesDeClub(club), ...ultimasSolicitudes.filter((s) => s.esPrueba)])];
  if (aBorrar.length === 0) {
    avisoPruebas("No hay inscripciones de prueba para borrar.");
    return;
  }
  if (!confirm(`¿Borrar ${aBorrar.length} inscripciones del club de pruebas? El club se mantiene.`)) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await Promise.all(aBorrar.map((s) => deleteDoc(doc(db, "solicitudes", s.id))));
    avisoPruebas(`Se borraron ${aBorrar.length} inscripciones de prueba.`);
  } catch (err) {
    console.error(err);
    avisoPruebas("No se pudieron borrar todas las inscripciones.", "error");
  } finally {
    btn.disabled = false;
  }
});
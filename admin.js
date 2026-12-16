import {
  db,
  auth,
  collection,
  addDoc,
  onSnapshot,
  doc,
  getDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  query,
  where,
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
  llamarAppsScript,
  hoyISO,
  colorParaCategoria,
  colorDeClub,
  monograma,
  confirmar,
  pedirTexto,
  avisar,
  hitosDeClub,
  semestreActual,
  nombreSemestre,
  recomprimirDataUrl,
  partesFecha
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
    adminPanel.style.display = "";
    $("usuario-actual").textContent = user.displayName || user.email;
    $("avatar-usuario").textContent = (user.displayName || user.email || "A").trim().charAt(0).toUpperCase();
    if (!listenersIniciados) {
      listenersIniciados = true;
      cargarClubes();
      cargarSolicitudes();
      cargarCampos();
      cargarEspacios();
      cargarSolicitudesEspacio();
      cargarPortada();
      cargarActividades();
      cargarRecursos();
    }
  } else {
    loginPanel.style.display = "block";
    adminPanel.style.display = "none";
  }
});

/* ============================================================
   TABS
   ============================================================ */
const TITULOS_TAB = {
  inicio: "Inicio",
  clubes: "Clubes",
  encargado: "Vista encargado",
  propuestas: "Propuestas de club",
  incorporaciones: "Incorporaciones",
  espacios: "Espacios",
  formulario: "Formulario «Crear club»",
  recursos: "Recursos para encargados",
  portada: "Portada",
  pruebas: "Zona de pruebas"
};
function abrirTab(nombre) {
  document.querySelectorAll(".admin-tabs [data-tab]").forEach((b) => {
    const activo = b.dataset.tab === nombre;
    b.classList.toggle("activo", activo);
    if (activo) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".admin-panel").forEach((p) => p.classList.toggle("activo", p.id === "tab-" + nombre));
  $("titulo-seccion").textContent = TITULOS_TAB[nombre] || "";
  window.scrollTo({ top: 0 });
}
{
  const hoy = new Date().toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long" });
  $("fecha-hoy").textContent = hoy;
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
    renderInicio();
    repararDatosAntiguos();
    aliviarFotosPesadas();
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
      const ok = await confirmar({
        titulo: `¿Borrar «${club.nombre}»?`,
        mensaje: "Sus inscripciones quedan guardadas, pero el club deja de existir y desaparece del sitio.",
        aceptar: "Borrar club",
        peligro: true
      });
      if (ok) {
        await deleteDoc(doc(db, "clubes", club.id));
        avisar("Club borrado.", "ok");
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
    renderInicio();
    repararDatosAntiguos();
  });
}

function cambiarEstadoSolicitud(id, estado) {
  return updateDoc(doc(db, "solicitudes", id), { estado });
}

// Filtro de texto en Propuestas e Incorporaciones (también lo usa el buscador Ctrl+K)
function coincide(s, texto) {
  if (!texto) return true;
  const t = texto.toLowerCase();
  return [s.nombre, s.email, s.telefono, nombreClubDe(s), s.nombreClub]
    .some((v) => String(v || "").toLowerCase().includes(t));
}
function renderListaSolicitudes() {
  const tP = $("buscar-propuestas").value.trim();
  const tI = $("buscar-incorporaciones").value.trim();
  const propuestas = ultimasSolicitudes.filter((s) => s.tipo !== "inscripcion" && coincide(s, tP));
  const incorporaciones = ultimasSolicitudes.filter((s) => s.tipo === "inscripcion" && coincide(s, tI));
  pintarLista(listaPropuestas, propuestas, tP ? "No hay propuestas que coincidan." : "Todavía no hay propuestas de nuevos clubes.");
  pintarLista(listaIncorporaciones, incorporaciones, tI ? "No hay incorporaciones que coincidan." : "Todavía no hay incorporaciones.");
  actualizarCuentas();
}
$("buscar-propuestas").addEventListener("input", renderListaSolicitudes);
$("buscar-incorporaciones").addEventListener("input", renderListaSolicitudes);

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
      const ok = await confirmar({
        titulo: `¿Borrar el espacio «${esp.nombre}»?`,
        mensaje: "Las solicitudes antiguas se mantienen.",
        aceptar: "Borrar espacio",
        peligro: true
      });
      if (ok) await deleteDoc(doc(db, "espacios", esp.id));
    });
    listaEspacios.appendChild(item);
  });
}

function cargarSolicitudesEspacio() {
  onSnapshot(collection(db, "solicitudesEspacio"), (snap) => {
    solicitudesEspacio = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.horaInicio || "").localeCompare(b.horaInicio || ""));
    renderSolicitudesEspacio();
    renderInicio();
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
  actualizarCuentas();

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
      const ok = await confirmar({
        titulo: "¿Borrar esta solicitud de espacio?",
        mensaje: "No se le avisa al encargado.",
        aceptar: "Borrar",
        peligro: true
      });
      if (ok) await deleteDoc(doc(db, "solicitudesEspacio", s.id));
    });
    cont.appendChild(item);
  });
}

async function responderEspacio(s, estado, btn) {
  const comentario = await pedirTexto({
    titulo: estado === "aprobado" ? `Aprobar ${s.espacioNombre}` : `Rechazar ${s.espacioNombre}`,
    mensaje: estado === "aprobado"
      ? "Comentario para el encargado (opcional). Ej: la llave se retira en la DAE."
      : "¿Por qué no se aprueba? (opcional, le llega al encargado por correo)",
    valor: s.comentarioAdmin || "",
    aceptar: estado === "aprobado" ? "Aprobar y avisar" : "Rechazar y avisar",
    peligro: estado !== "aprobado"
  });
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
      avisar(`Espacio ${estado === "aprobado" ? "aprobado" : "rechazado"}. Se avisó a ${s.solicitanteEmail}.`, "ok");
    } catch (err) {
      console.error(err);
      mostrarEstado(estadoEl, "Se guardó la respuesta, pero no se pudo enviar el correo: " + err.message, "error");
      avisar("Se guardó la respuesta, pero no se pudo enviar el correo.", "error");
    }
  } catch (err) {
    console.error(err);
    mostrarEstado(estadoEl, "No se pudo actualizar la solicitud.", "error");
    avisar("No se pudo actualizar la solicitud de espacio.", "error");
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
  heroImagenPendiente = await redimensionarImagen(file, 1400, 0.72);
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
  const ok = await confirmar({
    titulo: `¿Borrar ${aBorrar.length} inscripciones de prueba?`,
    mensaje: "El club de pruebas se mantiene.",
    aceptar: "Borrar",
    peligro: true
  });
  if (!ok) return;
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

/* ============================================================
   INICIO — cifras, bandeja «Para resolver», espacios de la semana,
   actividad reciente y clubes de un vistazo.
   Usa solo datos que el admin ya tiene cargados: no suma lecturas.
   ============================================================ */
const msDe = (t) => (t && t.toMillis ? t.toMillis() : 0);
const clubesReales = () => clubesActuales.filter((c) => !c.esPrueba);
const clubPorId = (id) => clubesActuales.find((c) => c.id === id);

function tiempoRelativo(ms) {
  if (!ms) return "";
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d === 1) return "ayer";
  if (d < 30) return `hace ${d} días`;
  return new Date(ms).toLocaleDateString("es-CL", { day: "numeric", month: "short" });
}

function colorDeSolicitud(s) {
  const c = s.clubId ? clubPorId(s.clubId) : clubesActuales.find((x) => x.nombre === s.club);
  if (c) return colorDeClub(c);
  return s.tipo === "inscripcion" ? "var(--brand-gris)" : "var(--sec-morado)";
}

function actualizarCuentas() {
  const n = {
    propuestas: ultimasSolicitudes.filter((s) => s.tipo !== "inscripcion" && s.estado === "pendiente").length,
    incorporaciones: ultimasSolicitudes.filter((s) => s.tipo === "inscripcion" && s.estado === "pendiente").length,
    espacios: solicitudesEspacio.filter((s) => s.estado === "pendiente").length
  };
  document.querySelectorAll("[data-cuenta]").forEach((el) => {
    const v = n[el.dataset.cuenta] || 0;
    el.textContent = v;
    el.hidden = v === 0;
  });
  return n;
}

let inicioProgramado = false;
function renderInicio() {
  // varios onSnapshot pueden llegar juntos: se pinta una sola vez por cuadro
  if (inicioProgramado) return;
  inicioProgramado = true;
  requestAnimationFrame(() => {
    inicioProgramado = false;
    pintarCifras();
    pintarBandeja();
    pintarSemana();
    pintarFeed();
    pintarVistazo();
  });
}

function pintarCifras() {
  const reales = clubesReales();
  const idsReales = new Set(reales.map((c) => c.id));
  const inscReales = ultimasSolicitudes.filter((s) => s.tipo === "inscripcion" && !s.esPrueba && (!s.clubId || idsReales.has(s.clubId)));
  const aprobadas = inscReales.filter((s) => s.estado === "aprobado");
  const personas = new Set(aprobadas.map((s) => (s.email || s.nombre || "").toLowerCase()).filter(Boolean)).size;
  const n = actualizarCuentas();
  const pendientes = n.propuestas + n.incorporaciones + n.espacios;
  const hace7 = Date.now() - 7 * 864e5;
  const semana = ultimasSolicitudes.filter((s) => !s.esPrueba && msDe(s.fecha) >= hace7).length;
  const abiertos = reales.filter((c) => !c.inscripcionesCerradas).length;

  const cifras = [
    { valor: reales.length, label: reales.length === 1 ? "Club activo" : "Clubes activos", sub: `${abiertos} con inscripciones abiertas`, clase: "cifra-panel--oscura" },
    { valor: personas, label: "Estudiantes en clubes", sub: `${aprobadas.length} inscripciones aprobadas`, clase: "" },
    { valor: pendientes, label: "Por resolver", sub: pendientes ? "entre solicitudes y espacios" : "todo al día", clase: "" },
    { valor: semana, label: "Solicitudes nuevas", sub: "en los últimos 7 días", clase: "cifra-panel--cian" }
  ];
  $("inicio-cifras").innerHTML = cifras.map((c) => `
    <div class="cifra-panel ${c.clase}">
      <span class="cifra-panel__label">${esc(c.label)}</span>
      <span class="cifra-panel__valor">${esc(c.valor)}</span>
      <span class="cifra-panel__sub">${esc(c.sub)}</span>
    </div>`).join("");
}

const ICONO_X = '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8"/></svg>';

function pintarBandeja() {
  const cont = $("bandeja-lista");
  const sol = ultimasSolicitudes.filter((s) => s.estado === "pendiente").map((s) => ({
    tipo: s.tipo === "inscripcion" ? "incorporacion" : "propuesta",
    ms: msDe(s.fecha),
    dato: s
  }));
  const esp = solicitudesEspacio.filter((s) => s.estado === "pendiente").map((s) => ({ tipo: "espacio", ms: msDe(s.creado), dato: s }));
  const todos = [...sol, ...esp].sort((a, b) => b.ms - a.ms);
  $("bandeja-meta").textContent = todos.length ? `${todos.length} ${todos.length === 1 ? "pendiente" : "pendientes"}` : "";

  if (!todos.length) {
    cont.innerHTML = `<div class="bandeja-vacia"><span class="bandeja-vacia__check" aria-hidden="true">✓</span><div><strong>Todo al día.</strong><br>No hay solicitudes ni espacios esperando respuesta.</div></div>`;
    return;
  }
  const visibles = todos.slice(0, 7);
  cont.innerHTML = "";
  visibles.forEach((it) => {
    const s = it.dato;
    let titulo, detalle, etiqueta, mono, color, tab;
    if (it.tipo === "espacio") {
      const c = clubPorId(s.clubId);
      etiqueta = "Espacio";
      titulo = `${s.espacioNombre} · ${fechaLarga(s.fecha).replace(/ de \d{4}$/, "")}, ${s.horaInicio}`;
      detalle = `${s.clubNombre}${s.motivo ? " · " + s.motivo : ""}${s.asistentes ? ` · ${s.asistentes} personas` : ""}`;
      mono = monograma(s.clubNombre);
      color = c ? colorDeClub(c) : "var(--brand-gris)";
      tab = "espacios";
    } else if (it.tipo === "incorporacion") {
      etiqueta = "Incorporación";
      titulo = `${s.nombre || s.email} → ${nombreClubDe(s)}`;
      detalle = [s.email, s.mensaje].filter(Boolean).join(" · ");
      mono = monograma(nombreClubDe(s));
      color = colorDeSolicitud(s);
      tab = "incorporaciones";
    } else {
      etiqueta = "Propuesta";
      titulo = s.nombreClub || "Nuevo club";
      detalle = `Propuesta de ${s.nombre || s.email}${s.mensaje ? " · " + s.mensaje : ""}`;
      mono = monograma(s.nombreClub || "Nuevo club");
      color = "var(--sec-morado)";
      tab = "propuestas";
    }
    const item = document.createElement("div");
    item.className = "bandeja-item";
    item.innerHTML = `
      <span class="bandeja-item__mono" style="background:${color}" aria-hidden="true">${esc(mono)}</span>
      <div class="bandeja-item__texto">
        <div class="bandeja-item__meta"><span class="chip-tipo chip-tipo--${it.tipo}">${etiqueta}</span>${s.esPrueba ? '<span class="chip-tipo chip-tipo--prueba">prueba</span>' : ""}<span>${esc(tiempoRelativo(it.ms))}</span></div>
        <div class="bandeja-item__titulo">${esc(titulo)}</div>
        ${detalle ? `<div class="bandeja-item__detalle">${esc(detalle)}</div>` : ""}
      </div>
      <div class="bandeja-item__acciones">
        <button class="boton-icono" type="button" data-accion="rechazar" aria-label="Rechazar">${ICONO_X}</button>
        <button class="boton-suave" type="button" data-accion="ver">Ver</button>
        <button class="boton-negro" type="button" data-accion="aprobar">${it.tipo === "incorporacion" ? "Aceptar" : "Aprobar"}</button>
      </div>`;
    item.querySelector('[data-accion="ver"]').addEventListener("click", () => {
      abrirTab(tab);
      if (tab === "incorporaciones" || tab === "propuestas") {
        const input = $("buscar-" + tab);
        input.value = s.email || s.nombre || "";
        renderListaSolicitudes();
      }
      if (tab === "espacios") {
        const chip = document.querySelector('#filtro-sol-espacio [data-filtro="pendiente"]');
        if (chip) chip.click();
      }
    });
    item.querySelector('[data-accion="aprobar"]').addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      if (it.tipo === "espacio") return responderEspacio(s, "aprobado", btn);
      btn.disabled = true;
      try {
        await cambiarEstadoSolicitud(s.id, "aprobado");
        avisar(it.tipo === "incorporacion" ? `${s.nombre || s.email} quedó en ${nombreClubDe(s)}.` : "Propuesta aprobada.", "ok");
      } catch (err) {
        console.error(err);
        btn.disabled = false;
        avisar("No se pudo aprobar.", "error");
      }
    });
    item.querySelector('[data-accion="rechazar"]').addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      if (it.tipo === "espacio") return responderEspacio(s, "rechazado", btn);
      const ok = await confirmar({
        titulo: "¿Rechazar esta solicitud?",
        mensaje: titulo,
        aceptar: "Rechazar",
        peligro: true
      });
      if (!ok) return;
      try {
        await cambiarEstadoSolicitud(s.id, "rechazado");
        avisar("Solicitud rechazada.", "ok");
      } catch (err) {
        console.error(err);
        avisar("No se pudo rechazar.", "error");
      }
    });
    cont.appendChild(item);
  });
  if (todos.length > visibles.length) {
    const mas = document.createElement("p");
    mas.className = "tarjeta__nota";
    mas.textContent = `Y ${todos.length - visibles.length} más en las pestañas de la izquierda.`;
    cont.appendChild(mas);
  }
}

function isoDe(fecha) {
  return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}-${String(fecha.getDate()).padStart(2, "0")}`;
}

function pintarSemana() {
  const hoy = new Date();
  const lunes = new Date(hoy);
  lunes.setDate(hoy.getDate() - ((hoy.getDay() + 6) % 7));
  const hoyIso = hoyISO();
  const DIAS_CORTOS = ["LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB", "DOM"];
  const html = DIAS_CORTOS.map((nombre, i) => {
    const d = new Date(lunes);
    d.setDate(lunes.getDate() + i);
    const iso = isoDe(d);
    const reservas = solicitudesEspacio
      .filter((s) => s.fecha === iso && (s.estado === "aprobado" || s.estado === "pendiente"))
      .sort((a, b) => (a.horaInicio || "").localeCompare(b.horaInicio || ""));
    return `
      <div class="semana__dia ${iso === hoyIso ? "semana__dia--hoy" : ""}">
        <div class="semana__nombre">${nombre} ${d.getDate()}</div>
        ${reservas.map((s) => `
          <div class="semana__bloque ${s.estado === "pendiente" ? "semana__bloque--pendiente" : ""}" title="${esc(`${s.clubNombre} · ${s.espacioNombre} · ${s.horaInicio}–${s.horaFin}`)}">
            <strong>${esc(s.horaInicio)}</strong> ${esc(s.clubNombre)}<br><span>${esc(s.espacioNombre)}</span>
          </div>`).join("")}
      </div>`;
  }).join("");
  $("semana-espacios").innerHTML = html;
}

function pintarFeed() {
  const eventos = [
    ...ultimasSolicitudes.filter((s) => !s.esPrueba).map((s) => {
      const club = nombreClubDe(s);
      let texto;
      if (s.tipo !== "inscripcion") texto = `${s.nombre || "Alguien"} propuso el club «${s.nombreClub || "sin nombre"}»`;
      else if (s.origen === "manual") texto = `${s.nombre || s.email} fue inscrito a mano en ${club}`;
      else texto = `${s.nombre || s.email} pidió unirse a ${club}`;
      return { ms: msDe(s.fecha), texto, color: colorDeSolicitud(s) };
    }),
    ...solicitudesEspacio.map((s) => {
      const c = clubPorId(s.clubId);
      return { ms: msDe(s.creado), texto: `${s.clubNombre} pidió ${s.espacioNombre} para el ${fechaLarga(s.fecha).replace(/ de \d{4}$/, "")}`, color: c ? colorDeClub(c) : "var(--accent)" };
    }),
    ...actividadesRecientes.filter((a) => !a.esPrueba).map((a) => {
      const c = clubPorId(a.clubId);
      const n = Number(a.asistentesCount) || 0;
      const texto = n
        ? `${n} ${n === 1 ? "asistente" : "asistentes"} con QR en «${a.titulo}» (${a.clubNombre})`
        : `${a.clubNombre} publicó «${a.titulo}» para el ${fechaLarga(a.fecha).replace(/ de \d{4}$/, "")}`;
      return { ms: msDe(a.creado), texto, color: c ? colorDeClub(c) : "var(--accent)" };
    })
  ].filter((e) => e.ms).sort((a, b) => b.ms - a.ms).slice(0, 6);

  $("feed-reciente").innerHTML = eventos.length
    ? eventos.map((e) => `<li><span class="feed__punto" style="background:${e.color}"></span><div><div>${esc(e.texto)}</div><div class="feed__hace">${esc(tiempoRelativo(e.ms))}</div></div></li>`).join("")
    : '<li class="feed__vacio">Aún no hay movimiento.</li>';
}

function actividadesDe(clubId) {
  return actividadesRecientes.filter((a) => a.clubId === clubId);
}
function ultimaActividad(clubId) {
  const hoy = hoyISO();
  return actividadesDe(clubId).filter((a) => (a.fecha || "") <= hoy).sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""))[0] || null;
}
function diasDesde(iso) {
  if (!iso) return Infinity;
  return Math.round((new Date(hoyISO() + "T12:00") - new Date(iso + "T12:00")) / 864e5);
}

function estadoDeClub(c, nMiembros) {
  const ultima = ultimaActividad(c.id);
  const proxima = actividadesDe(c.id).some((a) => (a.fecha || "") >= hoyISO());
  const alertas = [];
  const atentos = [];
  if (!c.encargadoEmail) alertas.push("sin correo de encargado");
  if (ultima && diasDesde(ultima.fecha) > 60 && !proxima) alertas.push(`sin actividades hace ${diasDesde(ultima.fecha)} días`);
  if (nMiembros === 0) atentos.push("sin miembros");
  if (!ultima && !proxima) atentos.push("sin actividades todavía");
  if (c.inscripcionesCerradas) atentos.push("inscripciones pausadas");
  if (c.semestreConfirmado !== semestreActual()) atentos.push("semestre sin confirmar");
  if (alertas.length) return { clase: "alerta", texto: "Revisar", motivo: [...alertas, ...atentos].join(" · ") };
  if (atentos.length) return { clase: "atento", texto: "Atento", motivo: atentos.join(" · ") };
  return { clase: "ok", texto: "Funcionando", motivo: "" };
}

function pintarVistazo() {
  const cont = $("vistazo-clubes");
  const reales = clubesReales();
  if (!reales.length) {
    cont.innerHTML = '<p class="ayuda" style="padding:16px 22px;margin:0">Todavía no hay clubes.</p>';
    return;
  }
  const orden = { alerta: 0, atento: 1, ok: 2 };
  const filas = reales.map((c) => {
    const nM = miembrosDeClub(c).length;
    return { c, nM, nP: pendientesDeClub(c).length, e: estadoDeClub(c, nM), hitos: hitosDeClub(c, nM, actividadesDe(c.id)) };
  }).sort((a, b) => orden[a.e.clase] - orden[b.e.clase] || (a.c.nombre || "").localeCompare(b.c.nombre || "", "es"));
  const sem = semestreActual();
  cont.innerHTML = `
    <table class="tabla-miembros tabla-vistazo">
      <thead><tr><th>Club</th><th class="num">Miembros</th><th class="num">Pend.</th><th>Ruta del club</th><th>Última actividad</th><th>Semestre</th><th>Estado</th></tr></thead>
      <tbody>
        ${filas.map(({ c, nM, nP, e, hitos }) => {
          const hechos = hitos.filter((h) => h.ok).length;
          const ultima = ultimaActividad(c.id);
          return `
          <tr>
            <td><button class="vistazo-club" type="button" data-abrir="${esc(c.id)}" title="Abrir el panel de este club">
              <span class="vistazo-club__mono" style="background:${colorDeClub(c)}" aria-hidden="true">${esc(monograma(c.nombre))}</span>
              <span><strong>${esc(c.nombre)}</strong><span class="vistazo-club__cat">${esc(c.encargadoNombre || c.encargadoEmail || "sin encargado")}</span></span>
            </button></td>
            <td class="num">${nM}</td>
            <td class="num">${nP || "—"}</td>
            <td><span class="ruta-mini" title="${esc(hitos.map((h) => (h.ok ? "✓ " : "· ") + h.titulo).join("\n"))}"><span class="ruta-mini__barra"><span style="width:${Math.round(hechos / hitos.length * 100)}%"></span></span><span class="ruta-mini__texto">${hechos}/${hitos.length}</span></span></td>
            <td>${ultima ? `${esc(ultima.titulo)}<span class="vistazo-club__cat">${esc(tiempoDias(ultima.fecha))}${ultima.asistentesCount ? ` · ${esc(ultima.asistentesCount)} asistentes` : ""}</span>` : '<span class="vistazo-club__cat">—</span>'}</td>
            <td>${c.semestreConfirmado === sem ? "✓ Confirmado" : '<span class="vistazo-club__cat">Sin confirmar</span>'}</td>
            <td><span class="semaforo semaforo--${e.clase}">${e.texto}</span>${e.motivo ? `<span class="semaforo__motivo">${esc(e.motivo)}</span>` : ""}</td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>`;
  cont.querySelectorAll("[data-abrir]").forEach((b) => b.addEventListener("click", () => abrirPanelClub(b.dataset.abrir)));
}
function tiempoDias(iso) {
  const d = diasDesde(iso);
  if (d === 0) return "hoy";
  if (d === 1) return "ayer";
  return `hace ${d} días`;
}

/* ============================================================
   ACTIVIDADES — las de los últimos 6 meses (para salud, ruta y feed)
   ============================================================ */
let actividadesRecientes = [];
function cargarActividades() {
  const desde = new Date();
  desde.setMonth(desde.getMonth() - 6);
  const iso = `${desde.getFullYear()}-${String(desde.getMonth() + 1).padStart(2, "0")}-${String(desde.getDate()).padStart(2, "0")}`;
  onSnapshot(query(collection(db, "actividades"), where("fecha", ">=", iso), orderBy("fecha")), (snap) => {
    actividadesRecientes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderInicio();
  }, (err) => console.warn("Actividades no disponibles (¿reglas de Firestore actualizadas?):", err.code || err));
}

/* ============================================================
   RECURSOS PARA ENCARGADOS — configuracion/recursos
   ============================================================ */
const recursosRef = doc(db, "configuracion", "recursos");
let recursosActuales = [];
function cargarRecursos() {
  onSnapshot(recursosRef, (d) => {
    recursosActuales = d.exists() ? (d.data().items || []) : [];
    pintarRecursos();
  });
}
function pintarRecursos() {
  const cont = $("lista-recursos");
  if (!recursosActuales.length) {
    cont.innerHTML = '<p class="ayuda">Todavía no hay recursos. Agrega el primero arriba.</p>';
    return;
  }
  cont.innerHTML = "";
  recursosActuales.forEach((r, i) => {
    const item = document.createElement("div");
    item.className = "item-admin";
    item.innerHTML = `
      <div><strong>${esc(r.titulo)}</strong><p style="margin-top:4px; font-size:0.85rem;"><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a></p></div>
      <div class="item-admin__acciones">
        ${i > 0 ? '<button class="btn-pdf" type="button" data-accion="subir">Subir</button>' : ""}
        <button class="btn-borrar" type="button" data-accion="borrar">Borrar</button>
      </div>`;
    const subir = item.querySelector('[data-accion="subir"]');
    if (subir) subir.addEventListener("click", () => {
      const nuevos = [...recursosActuales];
      [nuevos[i - 1], nuevos[i]] = [nuevos[i], nuevos[i - 1]];
      setDoc(recursosRef, { items: nuevos }, { merge: true });
    });
    item.querySelector('[data-accion="borrar"]').addEventListener("click", async () => {
      const ok = await confirmar({ titulo: `¿Quitar «${r.titulo}»?`, mensaje: "Deja de aparecer en el panel de los encargados.", aceptar: "Quitar", peligro: true });
      if (ok) await setDoc(recursosRef, { items: recursosActuales.filter((_, j) => j !== i) }, { merge: true });
    });
    cont.appendChild(item);
  });
}
$("form-recurso").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const titulo = f.titulo.value.trim();
  const url = f.url.value.trim();
  if (!titulo || !url) return;
  try {
    await setDoc(recursosRef, { items: [...recursosActuales, { titulo, url }] }, { merge: true });
    f.reset();
    avisar("Recurso agregado. Ya lo ven los encargados.", "ok");
  } catch (err) {
    console.error(err);
    avisar("No se pudo guardar el recurso.", "error");
  }
});

/* ============================================================
   FOTOS MÁS LIVIANAS — se achican solas las fotos antiguas
   Cada visita a la portada descarga todas las fotos de los clubes:
   mientras más livianas, más visitas caben en el plan gratis de Firebase.
   ============================================================ */
let fotosRevisadas = false;
async function aliviarFotosPesadas() {
  if (fotosRevisadas || !clubesCargados) return;
  fotosRevisadas = true;
  let ahorro = 0;
  let cuantas = 0;
  for (const c of clubesActuales) {
    if (!c.imagenUrl || c.imagenUrl.length < 110000 || !c.imagenUrl.startsWith("data:image")) continue;
    try {
      const nueva = await recomprimirDataUrl(c.imagenUrl, 640, 0.72);
      if (nueva.length < c.imagenUrl.length * 0.85) {
        await updateDoc(doc(db, "clubes", c.id), { imagenUrl: nueva });
        ahorro += c.imagenUrl.length - nueva.length;
        cuantas++;
      }
    } catch (err) {
      console.warn("No se pudo achicar la foto de", c.nombre, err);
    }
  }
  try {
    const snap = await getDoc(aparienciaDocRef);
    const hero = snap.exists() ? snap.data().heroImagen : "";
    if (hero && hero.length > 450000 && hero.startsWith("data:image")) {
      const nueva = await recomprimirDataUrl(hero, 1400, 0.72);
      if (nueva.length < hero.length * 0.85) {
        await setDoc(aparienciaDocRef, { heroImagen: nueva }, { merge: true });
        ahorro += hero.length - nueva.length;
        cuantas++;
      }
    }
  } catch (err) {
    console.warn("No se pudo revisar la foto de portada", err);
  }
  if (cuantas) {
    avisar(`Se achicaron ${cuantas} ${cuantas === 1 ? "foto" : "fotos"} (${Math.round(ahorro * 0.75 / 1024)} KB menos por visita a la portada).`, "ok");
  }
}

/* ============================================================
   BUSCADOR GLOBAL — Ctrl + K (o el botón de arriba)
   Busca en lo que ya está cargado: clubes y personas.
   ============================================================ */
const buscador = $("buscador");
const buscadorInput = $("buscador-input");
const buscadorResultados = $("buscador-resultados");
let resultadosBuscador = [];
let indiceBuscador = 0;

function abrirBuscador() {
  if (adminPanel.style.display === "none") return;
  buscadorInput.value = "";
  pintarResultadosBuscador();
  buscador.showModal();
  buscadorInput.focus();
}
$("btn-buscar").addEventListener("click", abrirBuscador);
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (buscador.open) buscador.close(); else abrirBuscador();
  }
});
buscador.addEventListener("click", (e) => { if (e.target === buscador) buscador.close(); });

function calcularResultados(texto) {
  const t = texto.trim().toLowerCase();
  if (!t) {
    return Object.entries(TITULOS_TAB).map(([tab, titulo]) => ({
      tipo: "Ir a", titulo, detalle: "", accion: () => abrirTab(tab)
    }));
  }
  const clubes = clubesActuales
    .filter((c) => [c.nombre, c.categoria, c.encargadoNombre, c.encargadoEmail].some((v) => String(v || "").toLowerCase().includes(t)))
    .slice(0, 5)
    .map((c) => ({
      tipo: "Club",
      titulo: c.nombre,
      detalle: [c.categoria, c.encargadoNombre || c.encargadoEmail].filter(Boolean).join(" · "),
      color: colorParaCategoria(c.categoria),
      accion: () => cargarClubEnFormulario(c)
    }));
  const vistos = new Set();
  const personas = ultimasSolicitudes
    .filter((s) => coincide(s, t))
    .filter((s) => {
      const clave = (s.email || s.nombre || "") + "|" + (s.tipo === "inscripcion" ? nombreClubDe(s) : "propuesta");
      if (vistos.has(clave)) return false;
      vistos.add(clave);
      return true;
    })
    .slice(0, 6)
    .map((s) => {
      const tab = s.tipo === "inscripcion" ? "incorporaciones" : "propuestas";
      return {
        tipo: s.tipo === "inscripcion" ? "Persona" : "Propuesta",
        titulo: s.nombre || s.email,
        detalle: `${s.tipo === "inscripcion" ? nombreClubDe(s) : "Propuso «" + (s.nombreClub || "") + "»"} · ${s.estado}`,
        accion: () => {
          abrirTab(tab);
          $("buscar-" + tab).value = s.email || s.nombre || "";
          renderListaSolicitudes();
        }
      };
    });
  return [...clubes, ...personas];
}

function pintarResultadosBuscador() {
  resultadosBuscador = calcularResultados(buscadorInput.value);
  indiceBuscador = 0;
  if (!resultadosBuscador.length) {
    buscadorResultados.innerHTML = '<li class="buscador__vacio">No encontramos nada con eso.</li>';
    return;
  }
  buscadorResultados.innerHTML = resultadosBuscador.map((r, i) => `
    <li><button type="button" class="buscador__item ${i === 0 ? "activo" : ""}" data-i="${i}">
      <span class="buscador__tipo">${esc(r.tipo)}</span>
      ${r.color ? `<span class="buscador__punto" style="background:${r.color}"></span>` : ""}
      <span class="buscador__titulo">${esc(r.titulo)}</span>
      ${r.detalle ? `<span class="buscador__detalle">${esc(r.detalle)}</span>` : ""}
    </button></li>`).join("");
}

function elegirResultado(i) {
  const r = resultadosBuscador[i];
  if (!r) return;
  buscador.close();
  r.accion();
}
buscadorInput.addEventListener("input", pintarResultadosBuscador);
buscadorResultados.addEventListener("click", (e) => {
  const b = e.target.closest("[data-i]");
  if (b) elegirResultado(Number(b.dataset.i));
});
buscadorInput.addEventListener("keydown", (e) => {
  const items = buscadorResultados.querySelectorAll("[data-i]");
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!items.length) return;
    indiceBuscador = (indiceBuscador + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items.forEach((it, i) => it.classList.toggle("activo", i === indiceBuscador));
    items[indiceBuscador].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter") {
    e.preventDefault();
    elegirResultado(indiceBuscador);
  }
});

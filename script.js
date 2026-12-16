import {
  db,
  auth,
  googleProvider,
  collection,
  addDoc,
  onSnapshot,
  serverTimestamp,
  query,
  orderBy,
  where,
  limit,
  doc,
  signInWithPopup,
  onAuthStateChanged,
  signOut,
  esEmailAdmin
} from "./firebase-config.js";
import { esc, llamarAppsScript, colorParaCategoria, colorDeClub, monograma, hoyISO, partesFecha } from "./comun.js";

let todosLosClubes = []; // incluye el club de pruebas (para saber quién es encargado)
let clubes = [];         // los que se muestran
let categoriaActiva = "todas";
let clubActual = null;   // club abierto actualmente en el modal de detalle
let camposFormularioClub = []; // campos configurables (definidos desde el admin)

let resolverClubesListos;
const clubesListos = new Promise((r) => (resolverClubesListos = r));

// Modo prueba: index.html?prueba=1 muestra también el club de pruebas (oculto para el público)
const MODO_PRUEBA = new URLSearchParams(location.search).has("prueba");
if (MODO_PRUEBA) {
  const avisoPrueba = document.createElement("div");
  avisoPrueba.textContent = "Modo prueba: estás viendo el club de pruebas";
  avisoPrueba.style.cssText = "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:200;background:#b9950a;color:#fff;padding:8px 16px;border-radius:999px;font-size:0.82rem;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.25);pointer-events:none;";
  document.body.appendChild(avisoPrueba);
}

// Color por categoría y monograma: vienen de comun.js (los comparten los paneles)

// Aviso flotante (para el login)
function aviso(texto, tipo = "info") {
  const viejo = document.getElementById("aviso-flotante");
  if (viejo) viejo.remove();
  const el = document.createElement("div");
  el.id = "aviso-flotante";
  el.setAttribute("role", "status");
  el.textContent = texto;
  el.style.cssText = `position:fixed;top:calc(var(--nav-h) + 14px);left:50%;transform:translateX(-50%);z-index:300;max-width:min(92vw,520px);background:${tipo === "error" ? "#e70d63" : "#0d0f10"};color:#fff;padding:12px 18px;border-radius:14px;font-size:0.9rem;line-height:1.4;box-shadow:0 12px 32px rgba(0,0,0,0.28);text-align:center;`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 7000);
}

// Abrir / cerrar modales: bloquea el scroll del fondo, Escape cierra, el foco vuelve a donde estaba
let overlayAbierto = null;
let focoPrevio = null;
function abrirOverlay(el) {
  focoPrevio = document.activeElement;
  overlayAbierto = el;
  el.classList.add("abierto");
  el.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  const cerrar = el.querySelector(".modal__cerrar");
  if (cerrar) setTimeout(() => cerrar.focus({ preventScroll: true }), 30);
}
function cerrarOverlay(el) {
  el.classList.remove("abierto");
  el.setAttribute("aria-hidden", "true");
  if (overlayAbierto === el) overlayAbierto = null;
  document.body.style.overflow = "";
  if (focoPrevio && typeof focoPrevio.focus === "function") focoPrevio.focus({ preventScroll: true });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && overlayAbierto) cerrarOverlay(overlayAbierto);
});

const grid = document.getElementById("clubes-grid");
const vacio = document.getElementById("clubes-vacio");
const filtrosEl = document.getElementById("filtros");

/* ============================================================
   0) INGRESAR CON GOOGLE — redirige según el rol
   ============================================================ */
const btnIngresar = document.getElementById("btn-ingresar");
let usuarioActual = null;

onAuthStateChanged(auth, (user) => {
  usuarioActual = user;
  btnIngresar.textContent = user ? "Mi espacio" : "Ingresar";
});

async function dirigirSegunRol(user) {
  const email = (user.email || "").toLowerCase();
  if (esEmailAdmin(email)) {
    location.href = "admin.html";
    return;
  }
  await clubesListos;
  const mios = todosLosClubes.filter((c) => (c.encargadoEmail || "").trim().toLowerCase() === email);
  if (mios.length > 0) {
    location.href = "panel-club.html" + (mios.length === 1 ? "?club=" + encodeURIComponent(mios[0].id) : "");
    return;
  }
  // estudiantes: ven sus clubes, el estado de sus solicitudes y lo que viene
  location.href = "mis-clubes.html";
}

btnIngresar.addEventListener("click", async (e) => {
  e.preventDefault();
  try {
    let user = usuarioActual;
    if (!user) {
      btnIngresar.textContent = "Abriendo Google…";
      const resultado = await signInWithPopup(auth, googleProvider);
      user = resultado.user;
    }
    btnIngresar.textContent = "Entrando…";
    await dirigirSegunRol(user);
  } catch (err) {
    btnIngresar.textContent = usuarioActual ? "Mi espacio" : "Ingresar";
    if (err && err.code === "auth/popup-closed-by-user") return;
    console.error(err);
    const mensajes = {
      "auth/unauthorized-domain": "Este dominio no está autorizado en Firebase (Authentication → Configuración → Dominios autorizados).",
      "auth/popup-blocked": "El navegador bloqueó la ventana de Google. Permite ventanas emergentes e intenta de nuevo."
    };
    aviso(mensajes[err && err.code] || "No se pudo ingresar con Google.", "error");
  }
});

/* ============================================================
   1) FOTO DE PORTADA DEL HERO (configurable desde el admin)
   ============================================================ */
onSnapshot(doc(db, "configuracion", "apariencia"), (docSnap) => {
  const heroEl = document.getElementById("hero");
  const data = docSnap.exists() ? docSnap.data() : {};
  if (data.heroImagen) {
    heroEl.style.backgroundImage = `url(${data.heroImagen})`;
    heroEl.classList.add("hero--foto");
  } else {
    heroEl.style.backgroundImage = "";
    heroEl.classList.remove("hero--foto");
  }
});

/* ============================================================
   2) CARGAR CLUBES EN TIEMPO REAL
   ============================================================ */
const clubesQuery = query(collection(db, "clubes"), orderBy("nombre"));
onSnapshot(clubesQuery, (snapshot) => {
  todosLosClubes = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
  clubes = todosLosClubes.filter((c) => MODO_PRUEBA || !c.esPrueba);
  resolverClubesListos();
  renderFiltros();
  renderClubes();
  renderAgenda();
}, (error) => {
  vacio.textContent = "No se pudieron cargar los clubes. Revisa la configuración de Firebase.";
  resolverClubesListos();
  console.error(error);
});

function renderFiltros() {
  const categorias = ["todas", ...new Set(clubes.map((c) => c.categoria).filter(Boolean))];
  if (!categorias.includes(categoriaActiva)) categoriaActiva = "todas";
  filtrosEl.innerHTML = "";
  categorias.forEach((cat) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "filtro-chip" + (cat === categoriaActiva ? " activo" : "");
    chip.setAttribute("aria-pressed", cat === categoriaActiva ? "true" : "false");
    if (cat === "todas") {
      chip.textContent = "Todas";
    } else {
      chip.style.setProperty("--cat-color", colorParaCategoria(cat));
      chip.innerHTML = `<span class="filtro-chip__punto"></span>${esc(cat)}`;
    }
    chip.addEventListener("click", () => {
      categoriaActiva = cat;
      renderFiltros();
      renderClubes();
    });
    filtrosEl.appendChild(chip);
  });
}

const ICONO_FLECHA = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8h9M8.5 4l4 4-4 4"/></svg>';

function renderClubes() {
  const lista = categoriaActiva === "todas" ? clubes : clubes.filter((c) => c.categoria === categoriaActiva);
  grid.innerHTML = "";

  const areas = new Set(clubes.map((c) => c.categoria).filter(Boolean)).size;
  const conteo = document.getElementById("clubes-count");
  if (conteo) {
    conteo.textContent = clubes.length === 0 ? "" :
      `${clubes.length} ${clubes.length === 1 ? "club" : "clubes"}` + (areas ? ` en ${areas} ${areas === 1 ? "área" : "áreas"}` : "");
  }

  renderHeroTiles();
  renderPortadaViva();

  if (lista.length === 0) {
    vacio.style.display = "block";
    vacio.textContent = clubes.length === 0
      ? "Todavía no hay clubes cargados."
      : "No hay clubes en esta área por ahora.";
    grid.appendChild(vacio);
    return;
  }

  lista.forEach((club) => {
    const card = document.createElement("article");
    card.className = "club-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Ver detalles de ${club.nombre}`);
    card.style.setProperty("--cat-color", colorDeClub(club));
    card.innerHTML = `
      <div class="club-card__media">
        ${club.imagenUrl
          ? `<img class="club-card__imagen" src="${esc(club.imagenUrl)}" alt="" loading="lazy">`
          : `<span class="club-card__mono" aria-hidden="true">${esc(monograma(club.nombre))}</span>`}
        ${club.categoria ? `<span class="club-card__categoria">${esc(club.categoria)}</span>` : ""}
      </div>
      <div class="club-card__body">
        <h3 class="club-card__nombre">${esc(club.nombre)}</h3>
        <p class="club-card__descripcion">${esc(club.descripcion || "")}</p>
        <span class="club-card__cta">Ver detalles <span class="club-card__flecha">${ICONO_FLECHA}</span></span>
      </div>
    `;
    card.addEventListener("click", () => abrirModal(club));
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirModal(club); }
    });
    grid.appendChild(card);
  });
}

// Portada "noche": píldora del hero, cifras y cinta con nombres (solo datos reales)
const ICONO_ESTRELLA = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 0l1.8 5.2L14 7l-5.2 1.8L7 14l-1.8-5.2L0 7l5.2-1.8z" fill="currentColor"/></svg>';
let cintaFirma = "";
function renderPortadaViva() {
  const total = clubes.length;
  const areas = new Set(clubes.map((c) => c.categoria).filter(Boolean)).size;
  const abiertos = clubes.filter((c) => !c.inscripcionesCerradas).length;

  const pulso = document.getElementById("hero-pulso");
  if (pulso) {
    pulso.hidden = total === 0;
    document.getElementById("hero-pulso-texto").textContent =
      `${total} ${total === 1 ? "club activo" : "clubes activos"}`;
  }

  const cifras = document.getElementById("cifras");
  if (cifras) {
    cifras.hidden = total === 0;
    document.getElementById("cifra-clubes").textContent = total;
    document.getElementById("cifra-clubes-texto").textContent = total === 1 ? "club activo" : "clubes activos";
    document.getElementById("cifra-areas").textContent = areas;
    document.getElementById("cifra-areas-texto").textContent = areas === 1 ? "área" : "áreas distintas";
    document.getElementById("cifra-abiertos").textContent = abiertos;
    document.getElementById("cifra-abiertos-texto").textContent =
      abiertos === 1 ? "club con inscripciones abiertas" : "con inscripciones abiertas";
  }

  const cinta = document.getElementById("cinta");
  const pista = document.getElementById("cinta-pista");
  if (!cinta || !pista) return;
  const nombres = clubes.map((c) => c.nombre).filter(Boolean);
  const firma = nombres.join("|");
  if (firma === cintaFirma) return;
  cintaFirma = firma;
  cinta.hidden = nombres.length === 0;
  if (!nombres.length) { pista.innerHTML = ""; return; }
  // repetir hasta tener suficientes nombres para cubrir pantallas anchas, y duplicar para el loop
  let tramo = [...nombres];
  while (tramo.length < 10) tramo = tramo.concat(nombres);
  const html = tramo.map((n) => `<span class="cinta__item">${esc(n)}${ICONO_ESTRELLA}</span>`).join("");
  pista.innerHTML = html + html;
}

// Tarjetas apiladas del hero: clubes reales, de áreas distintas
let tilesFirma = "";
function renderHeroTiles() {
  const cont = document.getElementById("hero-tiles");
  if (!cont) return;
  const elegidos = [];
  const vistas = new Set();
  clubes.forEach((c) => {
    const clave = c.categoria || c.id;
    if (elegidos.length < 3 && !vistas.has(clave)) { vistas.add(clave); elegidos.push(c); }
  });
  clubes.forEach((c) => { if (elegidos.length < 3 && !elegidos.includes(c)) elegidos.push(c); });

  const firma = elegidos.map((c) => c.id + c.nombre + (c.categoria || "")).join("|");
  if (firma === tilesFirma) return;
  tilesFirma = firma;

  cont.innerHTML = "";
  elegidos.forEach((club) => {
    const t = document.createElement("button");
    t.type = "button";
    t.className = "hero-tile";
    t.setAttribute("aria-label", `Ver detalles de ${club.nombre}`);
    t.style.setProperty("--cat-color", colorDeClub(club));
    t.innerHTML = `
      <span class="hero-tile__top"><span class="hero-tile__mono" aria-hidden="true">${esc(monograma(club.nombre))}</span></span>
      <span class="hero-tile__info">
        <span class="hero-tile__nombre">${esc(club.nombre)}</span>
        ${club.categoria ? `<span class="hero-tile__cat">${esc(club.categoria)}</span>` : ""}
      </span>`;
    t.addEventListener("click", () => abrirModal(club));
    cont.appendChild(t);
  });
}

/* ============================================================
   3) MODAL DE DETALLE DE CLUB + INSCRIPCIÓN DESPLEGABLE
   ============================================================ */
const overlay = document.getElementById("modal-overlay");
const modalCategoria = document.getElementById("modal-categoria");
const modalTitulo = document.getElementById("modal-titulo");
const modalDescripcion = document.getElementById("modal-descripcion");
const modalEncargado = document.getElementById("modal-encargado");
const modalAcciones = document.getElementById("modal-acciones");
const modalImagen = document.getElementById("modal-imagen");
const btnToggleInscripcion = document.getElementById("btn-toggle-inscripcion");
const formInscripcion = document.getElementById("form-inscripcion");
const modalBanner = document.getElementById("modal-banner");
const modalMono = document.getElementById("modal-mono");

// Lee el estado más reciente del club (por si se pausaron las inscripciones con el modal abierto)
function inscripcionesPausadas(club) {
  if (!club) return false;
  const actual = todosLosClubes.find((c) => c.id === club.id) || club;
  return !!actual.inscripcionesCerradas;
}

function abrirModal(club) {
  clubActual = club;
  abrirOverlay(overlay);
  try {
    const colorCat = colorDeClub(club);
    modalBanner.style.setProperty("--cat-color", colorCat);
    modalBanner.classList.remove("sin-banner");
    if (club.imagenUrl) {
      modalImagen.src = club.imagenUrl;
      modalImagen.style.display = "block";
      modalBanner.classList.add("con-imagen");
    } else {
      modalImagen.removeAttribute("src");
      modalImagen.style.display = "none";
      modalBanner.classList.remove("con-imagen");
    }
    modalMono.textContent = monograma(club.nombre);

    modalCategoria.textContent = club.categoria || "";
    modalCategoria.style.display = club.categoria ? "inline-flex" : "none";
    modalCategoria.style.color = colorCat;
    modalCategoria.style.background = club.categoria ? `color-mix(in srgb, ${colorCat} 13%, white)` : "transparent";
    modalTitulo.textContent = club.nombre || "";
    modalDescripcion.textContent = club.descripcion || "";
    if (club.encargadoNombre) {
      modalEncargado.textContent = `Encargado: ${club.encargadoNombre}`;
      modalEncargado.style.display = "block";
    } else {
      modalEncargado.style.display = "none";
    }

    pintarProximasDelClub(club);

    modalAcciones.innerHTML = "";
    if (club.whatsapp) {
      const a = document.createElement("a");
      a.href = club.whatsapp;
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "btn btn--secundario btn--block";
      a.textContent = "Unirme al grupo de WhatsApp";
      modalAcciones.appendChild(a);
    }
    if (club.otroLink) {
      const a = document.createElement("a");
      a.href = club.otroLink;
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "btn btn--ghost btn--block";
      a.textContent = club.otroLinkLabel || "Más información";
      modalAcciones.appendChild(a);
    }

    formInscripcion.style.display = "none";
    formInscripcion.reset();
    btnToggleInscripcion.textContent = "Inscribirme a este club";
    const estadoIns = formInscripcion.querySelector("[data-estado]");
    estadoIns.textContent = "";
    estadoIns.className = "form__estado";

    const pausadas = inscripcionesPausadas(club);
    btnToggleInscripcion.style.display = pausadas ? "none" : "";
    if (pausadas) {
      const avisoP = document.createElement("p");
      avisoP.className = "modal__encargado";
      avisoP.style.margin = "4px 0 0";
      avisoP.textContent = "Las inscripciones a este club están pausadas por ahora.";
      modalAcciones.appendChild(avisoP);
    }

    overlay.querySelector(".modal").scrollTop = 0;
  } catch (err) {
    console.error("Error al mostrar el detalle del club:", err);
  }
}

document.getElementById("modal-cerrar").addEventListener("click", () => cerrarOverlay(overlay));
overlay.addEventListener("click", (e) => { if (e.target === overlay) cerrarOverlay(overlay); });

btnToggleInscripcion.addEventListener("click", () => {
  const visible = formInscripcion.style.display !== "none";
  formInscripcion.style.display = visible ? "none" : "flex";
  btnToggleInscripcion.textContent = visible ? "Inscribirme a este club" : "Ocultar formulario";
});

formInscripcion.addEventListener("submit", async (e) => {
  e.preventDefault();
  const estadoEl = formInscripcion.querySelector("[data-estado]");
  const btnEnviar = formInscripcion.querySelector('button[type="submit"]');
  if (btnEnviar.disabled || !clubActual) return;

  if (inscripcionesPausadas(clubActual)) {
    estadoEl.className = "form__estado error";
    estadoEl.textContent = "Las inscripciones a este club se pausaron recién. Intenta más adelante.";
    return;
  }

  estadoEl.className = "form__estado";
  estadoEl.textContent = "Enviando…";
  btnEnviar.disabled = true;

  const datos = Object.fromEntries(new FormData(formInscripcion).entries());
  const limpio = {
    nombre: (datos.nombre || "").trim(),
    email: (datos.email || "").trim().toLowerCase(),
    telefono: (datos.telefono || "").trim(),
    mensaje: (datos.mensaje || "").trim()
  };

  try {
    await addDoc(collection(db, "solicitudes"), {
      tipo: "inscripcion",
      club: clubActual.nombre,
      clubId: clubActual.id,
      ...(clubActual.esPrueba ? { esPrueba: true } : {}),
      ...limpio,
      estado: "pendiente",
      fecha: serverTimestamp()
    });

    // el correo no bloquea: si falla, la solicitud igual quedó guardada
    llamarAppsScript("inscripcion", { clubId: clubActual.id, ...limpio })
      .catch((err) => console.error("No se pudo enviar el correo de inscripción:", err));

    estadoEl.className = "form__estado ok";
    estadoEl.textContent = "¡Listo! Recibimos tu solicitud. Te llegará un correo de confirmación.";
    formInscripcion.reset();
  } catch (err) {
    console.error(err);
    estadoEl.className = "form__estado error";
    estadoEl.textContent = "Algo falló al enviar. Intenta de nuevo en un momento.";
  } finally {
    btnEnviar.disabled = false;
  }
});

/* ============================================================
   4) MODAL "CREAR / POSTULAR UN CLUB" con campos configurables
   ============================================================ */
const overlayCrear = document.getElementById("modal-crear-overlay");
const formCrearClub = document.getElementById("form-crear-club");
const contenedorCamposExtra = document.getElementById("crear-campos-extra");

document.getElementById("btn-abrir-crear-club").addEventListener("click", () => abrirOverlay(overlayCrear));
document.getElementById("modal-crear-cerrar").addEventListener("click", () => cerrarOverlay(overlayCrear));
overlayCrear.addEventListener("click", (e) => { if (e.target === overlayCrear) cerrarOverlay(overlayCrear); });

const requisitosWrap = document.getElementById("requisitos-wrap");
const requisitosIntro = document.getElementById("requisitos-intro");
const requisitosGrid = document.getElementById("requisitos-grid");

function parsearBases(texto) {
  const lineas = (texto || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const items = [];
  const introLineas = [];
  lineas.forEach((linea) => {
    if (/^[-•]/.test(linea)) items.push(linea.replace(/^[-•]\s*/, ""));
    else introLineas.push(linea);
  });
  return { intro: introLineas.join(" "), items };
}

function renderRequisitos(bases) {
  const { intro, items } = parsearBases(bases);
  if (!intro && items.length === 0) {
    requisitosWrap.style.display = "none";
    return;
  }
  requisitosWrap.style.display = "block";
  requisitosIntro.textContent = intro;
  requisitosIntro.style.display = intro ? "block" : "none";
  requisitosGrid.innerHTML = "";
  items.forEach((item) => {
    const card = document.createElement("div");
    card.className = "requisito-card";
    card.innerHTML = `<span class="requisito-card__check">✓</span><span>${esc(item)}</span>`;
    requisitosGrid.appendChild(card);
  });
}

onSnapshot(doc(db, "configuracion", "formulario_club"), (docSnap) => {
  const data = docSnap.exists() ? docSnap.data() : {};
  camposFormularioClub = data.campos || [];
  renderRequisitos(data.bases || "");
  renderCamposExtra();
});

function renderCamposExtra() {
  contenedorCamposExtra.innerHTML = "";
  camposFormularioClub.forEach((campo) => {
    const wrapper = document.createElement("label");
    if (campo.tipo === "checkbox") {
      wrapper.className = "form__checkbox";
      wrapper.innerHTML = `<input type="checkbox" name="campo_${esc(campo.id)}"> ${esc(campo.etiqueta)}`;
    } else {
      wrapper.textContent = campo.etiqueta;
      const input = document.createElement("input");
      input.type = "text";
      input.name = `campo_${campo.id}`;
      if (campo.requerido) input.required = true;
      wrapper.appendChild(input);
    }
    contenedorCamposExtra.appendChild(wrapper);
  });
}

formCrearClub.addEventListener("submit", async (e) => {
  e.preventDefault();
  const estadoEl = formCrearClub.querySelector("[data-estado]");
  const btnEnviar = formCrearClub.querySelector('button[type="submit"]');
  if (btnEnviar.disabled) return;
  estadoEl.className = "form__estado";
  estadoEl.textContent = "Enviando…";
  btnEnviar.disabled = true;

  const datos = Object.fromEntries(new FormData(formCrearClub).entries());
  datos.email = (datos.email || "").trim().toLowerCase();

  // los checkboxes no marcados no vienen en FormData: forzamos su valor explícito
  camposFormularioClub.forEach((campo) => {
    if (campo.tipo === "checkbox") {
      const input = formCrearClub.querySelector(`[name="campo_${campo.id}"]`);
      datos[`campo_${campo.id}`] = !!(input && input.checked);
    }
  });

  const respuestas = camposFormularioClub.map((campo) => {
    const v = datos[`campo_${campo.id}`];
    return { etiqueta: campo.etiqueta, valor: campo.tipo === "checkbox" ? (v ? "Sí" : "No") : (v || "") };
  });

  try {
    await addDoc(collection(db, "solicitudes"), {
      tipo: "nuevo_club",
      ...datos,
      estado: "pendiente",
      fecha: serverTimestamp()
    });

    llamarAppsScript("nuevo_club", {
      nombre: datos.nombre || "",
      email: datos.email || "",
      telefono: datos.telefono || "",
      nombreClub: datos.nombreClub || "",
      mensaje: datos.mensaje || "",
      respuestas
    }).catch((err) => console.error("No se pudo enviar el correo de propuesta:", err));

    estadoEl.className = "form__estado ok";
    estadoEl.textContent = "¡Listo! Recibimos tu propuesta, pronto te contactamos.";
    formCrearClub.reset();
  } catch (err) {
    console.error(err);
    estadoEl.className = "form__estado error";
    estadoEl.textContent = "Algo falló al enviar. Intenta de nuevo en un momento.";
  } finally {
    btnEnviar.disabled = false;
  }
});
// Link directo a un club (lo copia el encargado desde su panel): index.html?club=ID abre su ficha
{
  const clubPedido = new URLSearchParams(location.search).get("club");
  if (clubPedido) {
    clubesListos.then(() => {
      const c = clubes.find((x) => x.id === clubPedido);
      if (c) {
        document.getElementById("clubes").scrollIntoView();
        abrirModal(c);
      }
    });
  }
}

/* ============================================================
   AGENDA — «Esta semana en Clubes»: próximas actividades de todos los clubes
   (una sola consulta con límite: pocas lecturas por visita)
   ============================================================ */
let proximasActividades = [];
const MAX_AGENDA = 8;

onSnapshot(
  query(collection(db, "actividades"), where("fecha", ">=", hoyISO()), orderBy("fecha"), limit(24)),
  (snap) => {
    proximasActividades = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .filter((a) => MODO_PRUEBA || !a.esPrueba)
      .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.horaInicio || "").localeCompare(b.horaInicio || ""));
    renderAgenda();
    if (clubActual) pintarProximasDelClub(clubActual);
  },
  (err) => console.warn("Agenda no disponible (¿reglas de Firestore actualizadas?):", err.code || err)
);

function renderAgenda() {
  const seccion = document.getElementById("agenda");
  const grid = document.getElementById("agenda-grid");
  if (!seccion || !grid) return;
  const idsVisibles = new Set(clubes.map((c) => c.id));
  const lista = proximasActividades.filter((a) => idsVisibles.has(a.clubId)).slice(0, MAX_AGENDA);
  seccion.hidden = lista.length === 0;
  const navAgenda = document.getElementById("nav-agenda");
  if (navAgenda) navAgenda.hidden = lista.length === 0;
  if (!lista.length) { grid.innerHTML = ""; return; }

  const hoy = hoyISO();
  const enSemana = lista.filter((a) => {
    const dias = (new Date(a.fecha + "T12:00") - new Date(hoy + "T12:00")) / 864e5;
    return dias <= 7;
  }).length;
  document.getElementById("agenda-meta").textContent = enSemana
    ? `${enSemana} ${enSemana === 1 ? "actividad" : "actividades"} en los próximos 7 días`
    : "Lo que viene";

  grid.innerHTML = "";
  lista.forEach((a) => {
    const club = clubes.find((c) => c.id === a.clubId);
    const f = partesFecha(a.fecha);
    const esHoy = a.fecha === hoy;
    const tarjeta = document.createElement("button");
    tarjeta.type = "button";
    tarjeta.className = "evento" + (esHoy ? " evento--hoy" : "");
    tarjeta.style.setProperty("--club-color", club ? colorDeClub(club) : "var(--accent)");
    tarjeta.setAttribute("aria-label", `${a.titulo}, ${a.clubNombre}, ${f.diaSemana} ${f.dia}. Ver el club`);
    tarjeta.innerHTML = `
      <span class="evento__fecha"><span class="evento__dia">${esc(f.dia)}</span><span class="evento__mes">${esc(esHoy ? "HOY" : f.mes)}</span></span>
      <span class="evento__texto">
        <span class="evento__club">${esc(a.clubNombre || (club && club.nombre) || "")}</span>
        <strong>${esc(a.titulo)}</strong>
        <span>${esc([f.diaSemana, a.horaInicio, a.lugar].filter(Boolean).join(" · "))}</span>
      </span>`;
    if (club) tarjeta.addEventListener("click", () => abrirModal(club));
    grid.appendChild(tarjeta);
  });
}

function pintarProximasDelClub(club) {
  const cont = document.getElementById("modal-proximas");
  if (!cont) return;
  const lista = proximasActividades.filter((a) => a.clubId === club.id).slice(0, 3);
  cont.hidden = lista.length === 0;
  if (!lista.length) { cont.innerHTML = ""; return; }
  cont.innerHTML = `
    <p class="modal__proximas-titulo">Próximas actividades</p>
    ${lista.map((a) => {
      const f = partesFecha(a.fecha);
      return `<div class="modal__actividad"><span class="modal__actividad-fecha">${esc(f.dia)} ${esc(f.mes)}</span><span><strong>${esc(a.titulo)}</strong><br>${esc([f.diaSemana, a.horaInicio, a.lugar].filter(Boolean).join(" · "))}</span></div>`;
    }).join("")}`;
}

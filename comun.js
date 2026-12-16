// ============================================================
// comun.js — funciones compartidas por el sitio, el admin y el panel del club
// ============================================================
import { APPS_SCRIPT_URL } from "./firebase-config.js";

// Escapa texto antes de meterlo en HTML
export function esc(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Timestamp de Firestore -> "09-11-26 16:00"
export function fechaTexto(fecha) {
  if (!fecha || typeof fecha.toDate !== "function") return "";
  return fecha.toDate().toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" });
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

// "2026-11-16" -> "lunes 16 de noviembre de 2026"
export function fechaLarga(iso) {
  if (!iso) return "";
  const [a, m, d] = String(iso).split("-").map(Number);
  const f = new Date(a, m - 1, d);
  if (isNaN(f.getTime())) return String(iso);
  return `${DIAS[f.getDay()]} ${d} de ${MESES[m - 1]} de ${a}`;
}

// "2026-11-16" -> "16-11-2026"
export function fechaCorta(iso) {
  if (!iso) return "";
  const [a, m, d] = String(iso).split("-");
  return d && m && a ? `${d}-${m}-${a}` : String(iso);
}

export function hoyISO() {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}-${String(h.getDate()).padStart(2, "0")}`;
}

export function formatoCLP(n) {
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(Number(n) || 0);
}

export function primerNombre(nombre) {
  return String(nombre || "").trim().split(/\s+/)[0] || "";
}

export function mostrarEstado(el, texto, tipo = "") {
  if (!el) return;
  el.className = "form__estado" + (tipo ? " " + tipo : "");
  el.textContent = texto;
}

// Convierte una foto a Base64 achicándola (Firestore tiene límite de ~1MB por documento)
// Fotos de club: 640 px y calidad 0,72 bastan para la tarjeta y la ficha (pesan ~40–60 KB)
export function redimensionarImagen(file, maxAncho = 640, calidad = 0.72) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxAncho) {
          h = Math.round(h * (maxAncho / w));
          w = maxAncho;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff"; // fondo blanco para PNG transparentes
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", calidad));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    lector.onerror = reject;
    lector.readAsDataURL(file);
  });
}

export function leerArchivo(file) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = (e) => resolve(e.target.result);
    lector.onerror = reject;
    lector.readAsDataURL(file);
  });
}

// Comprobantes de finanzas: imágenes se comprimen, PDF se guarda tal cual (máx. 700 KB)
const LIMITE_PDF = 700 * 1024;
const LIMITE_BASE64 = 950000;
export async function prepararComprobante(file) {
  if (!file) return null;
  let dataUrl;
  let tipo;
  if (file.type.startsWith("image/")) {
    dataUrl = await redimensionarImagen(file, 1400, 0.72);
    if (dataUrl.length > LIMITE_BASE64) dataUrl = await redimensionarImagen(file, 1000, 0.6);
    tipo = "image/jpeg";
  } else if (file.type === "application/pdf") {
    if (file.size > LIMITE_PDF) {
      throw new Error("El PDF pesa más de 700 KB. Comprímelo (por ejemplo en ilovepdf.com) o súbelo como foto.");
    }
    dataUrl = await leerArchivo(file);
    tipo = "application/pdf";
  } else {
    throw new Error("El comprobante debe ser una imagen (JPG, PNG) o un PDF.");
  }
  if (dataUrl.length > LIMITE_BASE64) throw new Error("El archivo es demasiado pesado. Prueba con uno más liviano.");
  return { dataUrl, tipo, nombre: file.name || "comprobante" };
}

// Las ventanas nuevas no abren "data:" directamente; se convierte a una URL temporal
export function dataUrlABlobUrl(dataUrl) {
  const [cabecera, datos] = String(dataUrl).split(",");
  const mime = (cabecera.match(/data:([^;]+)/) || [])[1] || "application/octet-stream";
  const binario = atob(datos || "");
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

// Texto plano del mensaje -> párrafos HTML (con links clickeables)
export function textoAHtml(texto) {
  const limpio = String(texto || "").replace(/\r/g, "").trim();
  if (!limpio) return "";
  return limpio
    .split(/\n{2,}/)
    .map((p) => {
      const conLinks = esc(p)
        .replace(/\n/g, "<br>")
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#006f9b;">$1</a>');
      return `<p style="margin:0 0 14px;">${conLinks}</p>`;
    })
    .join("");
}

// ============================================================
// PLANTILLA DE CORREO
// Es una copia EXACTA de la función plantilla() del Apps Script,
// así la vista previa del mailing se ve igual que el correo real.
// Si cambias una, cambia la otra.
// ============================================================
export function plantillaCorreo(o) {
  o = o || {};
  const filas = (o.filas || [])
    .filter((f) => f && f[1] !== undefined && f[1] !== null && String(f[1]) !== "")
    .map((f) =>
      '<tr>' +
        '<td style="padding:10px 12px 10px 0;border-bottom:1px solid #e6e8ea;color:#5d636a;font-size:13px;width:36%;vertical-align:top;">' + esc(f[0]) + '</td>' +
        '<td style="padding:10px 0;border-bottom:1px solid #e6e8ea;color:#0d0f10;font-size:14px;vertical-align:top;">' + esc(f[1]) + '</td>' +
      '</tr>')
    .join("");

  return '<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
  '<body style="margin:0;padding:0;background:#f4f5f6;">' +
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f6;padding:32px 12px;font-family:Arial,Helvetica,sans-serif;">' +
  '<tr><td align="center">' +
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;">' +
    (o.imagenSrc
      ? '<tr><td style="padding:0;"><img src="' + o.imagenSrc + '" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></td></tr>'
      : '') +
    '<tr><td style="background:#0d0f10;padding:26px 32px;">' +
      '<div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#00ADEF;font-weight:bold;">' + esc(o.etiqueta || "Clubes Finis") + '</div>' +
      '<div style="font-size:24px;line-height:1.25;color:#ffffff;font-weight:bold;margin-top:6px;">' + esc(o.titulo || "") + '</div>' +
    '</td></tr>' +
    '<tr><td style="padding:28px 32px 10px;color:#0d0f10;font-size:15px;line-height:1.6;">' +
      (o.saludo ? '<p style="margin:0 0 16px;">' + esc(o.saludo) + '</p>' : '') +
      (o.cuerpoHtml || '') +
      (filas ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 6px;border-top:1px solid #e6e8ea;">' + filas + '</table>' : '') +
      (o.boton && o.boton.url
        ? '<p style="margin:24px 0 10px;"><a href="' + esc(o.boton.url) + '" style="background:#00ADEF;color:#01202c;text-decoration:none;font-weight:bold;font-size:14px;padding:12px 24px;border-radius:999px;display:inline-block;">' + esc(o.boton.texto || "Abrir") + '</a></p>'
        : '') +
    '</td></tr>' +
    (o.firmaNombre
      ? '<tr><td style="padding:6px 32px 28px;"><p style="margin:0;border-top:1px solid #e6e8ea;padding-top:18px;font-size:14px;line-height:1.5;color:#0d0f10;"><strong>' + esc(o.firmaNombre) + '</strong><br><span style="color:#5d636a;">' + esc(o.firmaRol || "") + '</span></p></td></tr>'
      : '') +
    '<tr><td style="background:#f4f5f6;padding:18px 32px;color:#8a9096;font-size:12px;line-height:1.5;">' +
      esc(o.pie || "Dirección de Asuntos Estudiantiles y Vida Universitaria · Universidad Finis Terrae") +
    '</td></tr>' +
  '</table>' +
  '</td></tr></table></body></html>';
}

// ============================================================
// Llamada al Apps Script de correos.
// Si se pasa el usuario, se adjunta su token para que el script
// verifique que de verdad es admin o encargado del club.
// ============================================================
export async function llamarAppsScript(accion, datos = {}, user = null) {
  const cuerpo = { accion, ...datos };
  if (user) cuerpo.idToken = await user.getIdToken();
  const resp = await fetch(APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(cuerpo)
  });
  let resultado;
  try {
    resultado = await resp.json();
  } catch {
    resultado = { ok: resp.ok };
  }
  if (!resultado || resultado.ok === false) {
    throw new Error((resultado && resultado.error) || "El servicio de correos no respondió bien.");
  }
  return resultado;
}
/* ============================================================
   COLOR Y MONOGRAMA DE UN CLUB (los usan el sitio y los paneles)
   ============================================================ */
// Paleta SECUNDARIA de marca — solo para distinguir categorías/facultades.
export const PALETA_CATEGORIAS = [
  "#1357f3", "#2f8fd6", "#157579", "#3ba659",
  "#b9950a", "#d6489e", "#ff6c3d", "#e70d63", "#6d42c6"
];
export function colorParaCategoria(categoria) {
  if (!categoria) return "var(--accent)";
  let hash = 0;
  for (let i = 0; i < categoria.length; i++) hash += categoria.charCodeAt(i);
  return PALETA_CATEGORIAS[hash % PALETA_CATEGORIAS.length];
}

// Monograma del club: "Club de Debate" -> "CD", "Robótica" -> "Ro"
export function monograma(nombre) {
  const palabras = String(nombre || "").trim().split(/\s+/).filter((p) => p.length > 2);
  if (palabras.length >= 2) return (palabras[0][0] + palabras[1][0]).toUpperCase();
  const unica = (palabras[0] || String(nombre || "?")).slice(0, 2);
  return unica.charAt(0).toUpperCase() + unica.slice(1).toLowerCase();
}

/* ============================================================
   DIÁLOGOS Y AVISOS PROPIOS (reemplazan alert, confirm y prompt)
   No congelan la página, se ven con la marca y se cierran con Escape.
   ============================================================ */
function crearDialogo({ titulo, mensaje, aceptar, cancelar, peligro, conTexto, valor, placeholder }) {
  const d = document.createElement("dialog");
  d.className = "dialogo";
  d.innerHTML = `
    <form method="dialog" class="dialogo__caja">
      ${titulo ? `<h2 class="dialogo__titulo">${esc(titulo)}</h2>` : ""}
      ${mensaje ? `<p class="dialogo__mensaje">${esc(mensaje)}</p>` : ""}
      ${conTexto ? `<textarea class="dialogo__texto" rows="3" placeholder="${esc(placeholder || "")}">${esc(valor || "")}</textarea>` : ""}
      <div class="dialogo__botones">
        ${cancelar === false ? "" : `<button class="btn btn--ghost btn--sm" value="cancelar" type="submit">${esc(cancelar || "Cancelar")}</button>`}
        <button class="btn btn--sm ${peligro ? "btn--peligro" : "btn--primary"}" value="aceptar" type="submit">${esc(aceptar || "Aceptar")}</button>
      </div>
    </form>`;
  document.body.appendChild(d);
  return d;
}

function abrirDialogo(opciones) {
  return new Promise((resolver) => {
    const d = crearDialogo(opciones);
    d.addEventListener("close", () => {
      const ok = d.returnValue === "aceptar";
      const texto = d.querySelector(".dialogo__texto");
      resolver({ ok, texto: texto ? texto.value : "" });
      d.remove();
    });
    d.showModal();
    const foco = d.querySelector(".dialogo__texto") || d.querySelector('[value="aceptar"]');
    if (foco) foco.focus();
  });
}

// await confirmar({ titulo, mensaje, aceptar: "Borrar", peligro: true }) -> true / false
export async function confirmar(opciones) {
  const r = await abrirDialogo(opciones);
  return r.ok;
}

// await pedirTexto({ titulo, mensaje, valor }) -> texto escrito, o null si canceló
export async function pedirTexto(opciones) {
  const r = await abrirDialogo({ ...opciones, conTexto: true });
  return r.ok ? r.texto : null;
}

// Aviso flotante que se va solo: avisar("Guardado", "ok") · avisar("Algo falló", "error")
export function avisar(texto, tipo = "") {
  let zona = document.getElementById("zona-avisos");
  if (!zona) {
    zona = document.createElement("div");
    zona.id = "zona-avisos";
    zona.className = "zona-avisos";
    zona.setAttribute("role", "status");
    zona.setAttribute("aria-live", "polite");
    document.body.appendChild(zona);
  }
  const el = document.createElement("div");
  el.className = "aviso" + (tipo ? " aviso--" + tipo : "");
  el.textContent = texto;
  zona.appendChild(el);
  setTimeout(() => el.classList.add("aviso--saliendo"), 5200);
  setTimeout(() => el.remove(), 5600);
}

// Color del club: el que eligió el encargado, o el de su categoría
export function colorDeClub(club) {
  if (club && club.color && PALETA_CATEGORIAS.includes(club.color)) return club.color;
  return colorParaCategoria(club && club.categoria);
}

// "2027-1" (enero–julio) o "2027-2" (agosto–diciembre)
export function semestreActual(fecha = new Date()) {
  return `${fecha.getFullYear()}-${fecha.getMonth() < 7 ? 1 : 2}`;
}
export function nombreSemestre(codigo) {
  const [a, s] = String(codigo || "").split("-");
  return a ? `${s === "1" ? "primer" : "segundo"} semestre ${a}` : "";
}

// Vuelve a comprimir una imagen que ya está en base64 (para achicar fotos antiguas)
export function recomprimirDataUrl(dataUrl, maxAncho = 640, calidad = 0.72) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width;
      let h = img.height;
      if (w > maxAncho) {
        h = Math.round(h * (maxAncho / w));
        w = maxAncho;
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", calidad));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/* ============================================================
   RUTA DEL CLUB — 6 hitos que se calculan solos con los datos
   (los usan el panel del encargado y el admin, así siempre coinciden)
   ============================================================ */
export function hitosDeClub(club, nMiembros, actividadesDelClub = []) {
  const hoy = hoyISO();
  const pasadas = actividadesDelClub.filter((a) => (a.fecha || "") <= hoy);
  const maxAsistentes = actividadesDelClub.reduce((m, a) => Math.max(m, Number(a.asistentesCount) || 0), 0);
  return [
    { titulo: "Bases y descripción", ok: String(club.descripcion || "").trim().length >= 40, ayuda: "Una descripción de al menos dos líneas en «Página del club»." },
    { titulo: "Encargado asignado", ok: !!club.encargadoEmail, ayuda: "La DAE registra el correo del encargado." },
    { titulo: "Página completa", ok: !!club.imagenUrl && !!(club.whatsapp || club.otroLink), ayuda: "Foto del club y un link (WhatsApp o Instagram)." },
    { titulo: "Primeros 5 miembros", ok: nMiembros >= 5, ayuda: `Van ${nMiembros} de 5.` },
    { titulo: "Primera actividad", ok: pasadas.length > 0, ayuda: "Publica y realiza una actividad en «Actividades»." },
    { titulo: "Actividad con 10+ asistentes", ok: maxAsistentes >= 10, ayuda: maxAsistentes ? `Récord actual: ${maxAsistentes} asistentes con QR.` : "Toma asistencia con el QR." }
  ];
}

// Bloque de fecha (día grande + mes) para listas de actividades
export function partesFecha(iso) {
  const [a, m, d] = String(iso || "").split("-").map(Number);
  if (!a) return { dia: "", mes: "", diaSemana: "" };
  const f = new Date(a, m - 1, d);
  return {
    dia: d,
    mes: f.toLocaleDateString("es-CL", { month: "short" }).replace(".", "").toUpperCase(),
    diaSemana: f.toLocaleDateString("es-CL", { weekday: "long" })
  };
}

// Código aleatorio para el QR de asistencia
export function codigoAleatorio(largo = 10) {
  const letras = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(largo));
  return Array.from(bytes, (b) => letras[b % letras.length]).join("");
}

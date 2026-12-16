// ============================================================
// 1) Datos de tu proyecto de Firebase (ya están puestos)
// ============================================================
const firebaseConfig = {
  apiKey: "AIzaSyCaCk57oR_h1XR8xd4pA8c9rhaTd2OxDjc",
  authDomain: "clubes-finis-678d7.firebaseapp.com",
  projectId: "clubes-finis-678d7",
  storageBucket: "clubes-finis-678d7.firebasestorage.app",
  messagingSenderId: "103989212689",
  appId: "1:103989212689:web:684c3a92f404d2f93fe3b0"
};

// ============================================================
// 2) URL del Apps Script que envía los correos
//    (si creas un proyecto NUEVO de Apps Script, pega aquí la URL nueva)
// ============================================================
export const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwmyQqqK8XTvlafWPEHvE_bmhEgI2KynLtK4PsRQrUuIVVo2CQy_qbxzu91CKjWFGdNXA/exec";

// ============================================================
// 3) Correos con acceso al panel de administración
//    (deben coincidir con la lista de las reglas de Firestore
//     y con ADMIN_EMAILS del Apps Script)
// ============================================================
export const ADMIN_EMAILS = ["ssoto@uft.cl"];
export function esEmailAdmin(email) {
  return !!email && ADMIN_EMAILS.includes(email.toLowerCase());
}

// ============================================================
// No necesitas tocar nada de aquí para abajo
// ============================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  onSnapshot,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  setDoc,
  writeBatch,
  serverTimestamp,
  query,
  where,
  orderBy,
  limit
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export {
  collection,
  addDoc,
  onSnapshot,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  setDoc,
  writeBatch,
  serverTimestamp,
  query,
  where,
  orderBy,
  limit,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  signInWithPopup,
  sendPasswordResetEmail
};
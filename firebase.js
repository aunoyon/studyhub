import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  CACHE_SIZE_UNLIMITED,
  collection,
  doc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromServer,
  getDocsFromCache,
  setDoc,
  deleteField,
  increment,
  Bytes,
  waitForPendingWrites,
  terminate,
  clearIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export function signOutUser() {
  return signOut(auth);
}

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager(),
    cacheSizeBytes: CACHE_SIZE_UNLIMITED
  })
});

// Firestore tools used by the study app files
export {
  doc,
  collection,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromServer,
  getDocsFromCache,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  deleteField,
  increment,
  Bytes,
  waitForPendingWrites,
  terminate,
  clearIndexedDbPersistence
};
// END OF FILE: firebase.js

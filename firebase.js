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
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromServer,
  getDocsFromCache,
  setDoc,
  deleteField,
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

function notesCollection(uid) {
  return collection(db, "users", uid, "notes");
}

export function watchNotes(uid, onData, onError) {
  const q = query(notesCollection(uid), orderBy("createdAtMs", "desc"));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const notes = snapshot.docs.map((item) => ({
        id: item.id,
        ...item.data(),
        pendingSync: item.metadata.hasPendingWrites
      }));
      onData(notes, {
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites
      });
    },
    onError
  );
}

export function addNote(uid, title, text) {
  const now = Date.now();
  return addDoc(notesCollection(uid), {
    title,
    text,
    createdAtMs: now,
    updatedAtMs: now,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export function updateNote(uid, noteId, title, text) {
  return updateDoc(doc(db, "users", uid, "notes", noteId), {
    title,
    text,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp()
  });
}

export function deleteNote(uid, noteId) {
  return deleteDoc(doc(db, "users", uid, "notes", noteId));
}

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
  Bytes,
  waitForPendingWrites,
  terminate,
  clearIndexedDbPersistence
};
// END OF FILE: firebase.js

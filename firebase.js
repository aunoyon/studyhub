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

export function addNote(uid, title, text, extra = {}) {
  const now = Date.now();
  return addDoc(notesCollection(uid), {
    title: title || "",
    text: text || "",
    folderId: extra.folderId || "",
    subjectId: extra.subjectId || "",
    topicId: extra.topicId || "",
    bookId: extra.bookId || "",
    vaultType: extra.vaultType || "",
    tags: Array.isArray(extra.tags) ? extra.tags : [],
    cornell: Array.isArray(extra.cornell) ? extra.cornell : [],
    pinned: Boolean(extra.pinned),
    deleted: false,
    schemaVersion: 2,
    createdAtMs: now,
    updatedAtMs: now,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export function updateNote(uid, noteId, title, text, extra = null) {
  const payload = {
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp()
  };
  if (title !== undefined) payload.title = title;
  if (text !== undefined) payload.text = text;
  if (extra && typeof extra === "object") {
    Object.assign(payload, extra);
  }
  return updateDoc(doc(db, "users", uid, "notes", noteId), payload);
}

export function patchNote(uid, noteId, fields) {
  return updateDoc(doc(db, "users", uid, "notes", noteId), {
    ...fields,
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp()
  });
}

export function deleteNote(uid, noteId) {
  return deleteDoc(doc(db, "users", uid, "notes", noteId));
}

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
  clearIndexedDbPersistence,
  serverTimestamp
};

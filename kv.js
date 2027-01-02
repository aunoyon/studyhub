// kv.js - how one app "localStorage" value is kept in one Firestore document.
//
//   {k, s}      the value as plain text
//   {k, f, o}   a JSON object split into leaves, so two devices can change
//               different parts without overwriting each other ("o" keeps
//               the app's own order of the keys)
//   {k, z}      a big value, compressed
//
// A device may save changes without having seen what another device saved last.
// So a normal save writes only the parts that changed, and never removes a value
// kept in one piece ("s" or "z"): the parts are put on top of it when reading.
import { Bytes, deleteField } from "./firebase.js";

const PACK_ABOVE = 700000; // bytes of text: bigger values are compressed
const PACKED_MAX = 1000000; // Firestore refuses documents over 1 MiB
const MAP_DOC_MAX = 900000; // estimated size of a split document
const MAX_LEAVES = 4000; // Firestore limits index entries per document
const NAME_MAX = 1400; // bytes for one field name
const ID_MAX = 1500; // bytes for a document id

const encoder = new TextEncoder();
const bytesOf = (text) => encoder.encode(text).length;

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Returns the object only if writing it back gives exactly the same text,
// so nothing (big numbers, spacing) is ever changed by splitting it.
export function parseObject(text) {
  if (typeof text !== "string" || text[0] !== "{") return null;
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) && JSON.stringify(value) === text ? value : null;
  } catch {
    return null;
  }
}

// Sets a normal property, even when the name is "__proto__".
function put(target, name, value) {
  Object.defineProperty(target, name, { value, writable: true, enumerable: true, configurable: true });
}

// Map of JSON.stringify(path) -> JSON.stringify(leaf), in the app's order.
function flatten(value, path = [], out = new Map()) {
  if (isPlainObject(value) && Object.keys(value).length > 0) {
    for (const name of Object.keys(value)) flatten(value[name], [...path, name], out);
  } else {
    out.set(JSON.stringify(path), JSON.stringify(value));
  }
  return out;
}

// ---------- document ids ----------

function hash(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = Math.imul(b ^ c, 2246822519) >>> 0;
  }
  return a.toString(36) + "-" + b.toString(36) + "-" + text.length;
}

// Firestore does not allow a few ids, so those are written another way.
export function keyId(key) {
  if (key === "") return "%";
  let id = null;
  try {
    id = encodeURIComponent(key);
  } catch {
    // Half of an emoji: use the hashed id below.
  }
  // "|" cannot come out of encodeURIComponent, so this never meets a real key.
  if (id === null || id.length > ID_MAX) return "h|" + hash(key);
  if (id === "." || id === ".." || /^__.*__$/.test(id)) {
    return id.replace(/\./g, "%2E").replace(/_/g, "%5F");
  }
  return id;
}

// ---------- compression ----------

export async function gzip(data) {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzipText(parts) {
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

async function pack(text) {
  const packed = await gzip(text);
  if (packed.length > PACKED_MAX) {
    throw new Error("This app saves more than 1 MB of data, which is too big to sync.");
  }
  return Bytes.fromUint8Array(packed);
}

// ---------- choosing how to keep a value ----------

// "packed", "text" or "map" (with the leaves).
function look(text) {
  // One character is at most 3 bytes, so short texts need no counting.
  if (text.length * 3 > PACK_ABOVE && bytesOf(text) > PACK_ABOVE) return { kind: "packed" };
  const object = parseObject(text);
  if (!object) return { kind: "text" };
  const leaves = flatten(object);
  if (leaves.size > MAX_LEAVES) return { kind: "text" };
  let size = 0;
  for (const [path, leaf] of leaves) {
    if (path.length * 3 > NAME_MAX && bytesOf(path) > NAME_MAX) return { kind: "text" };
    size += path.length * 2 + leaf.length;
  }
  if (size * 3 > MAP_DOC_MAX) {
    size = 0;
    for (const [path, leaf] of leaves) size += bytesOf(path) * 2 + bytesOf(leaf);
    if (size > MAP_DOC_MAX) return { kind: "text" };
  }
  return { kind: "map", leaves };
}

// Firestore does not keep the order of "f", so "o" always keeps it.
const mapDoc = (key, leaves) => ({ k: key, f: Object.fromEntries(leaves), o: Array.from(leaves.keys()) });

// The whole document for a value: used to restore and to import.
export async function fullDoc(key, text) {
  const next = look(text);
  if (next.kind === "packed") return { k: key, z: await pack(text) };
  if (next.kind === "text") return { k: key, s: text };
  return mapDoc(key, next.leaves);
}

// The write that turns oldText (null = there was no value) into newText.
// Returns {data, merge}, or null when nothing changed. Big values are slower,
// so for them a promise of the same is returned.
//   every:     send all parts, not only the changed ones (after a failed save).
//   dropWhole: the account holds this value in one piece; turn it into parts.
//   replace:   overwrite the document, after a merged save was refused.
export function changeDoc(key, oldText, newText, { every = false, dropWhole = false, replace = false } = {}) {
  // The one-piece value may only be removed when every part is sent with it.
  const all = every || dropWhole;
  if (oldText === newText && !all && !replace) return null;
  const next = look(newText);
  if (next.kind === "packed") return pack(newText).then((z) => ({ data: { k: key, z }, merge: false }));
  if (next.kind === "text") return { data: { k: key, s: newText }, merge: false };

  const before = oldText === null ? null : look(oldText);
  if (replace || (!dropWhole && before && before.kind !== "map")) {
    return { data: mapDoc(key, next.leaves), merge: false };
  }

  // The parts this device had before, to see what changed and what was removed.
  let old = before && before.leaves;
  if (!old) {
    const object = all ? parseObject(oldText) : null;
    old = object ? flatten(object) : new Map();
  }
  const changes = [];
  for (const [path, leaf] of next.leaves) {
    if (all || old.get(path) !== leaf) changes.push([path, leaf]);
  }
  for (const path of old.keys()) {
    if (!next.leaves.has(path)) changes.push([path, deleteField()]);
  }
  const order = Array.from(next.leaves.keys());
  const moved = all || !before || order.length !== old.size ||
    Array.from(old.keys()).some((path, i) => order[i] !== path);
  if (changes.length === 0 && !moved) return null;

  const data = { k: key };
  if (dropWhole) {
    data.s = deleteField();
    data.z = deleteField();
  }
  if (changes.length) data.f = Object.fromEntries(changes);
  if (moved) data.o = order;
  return { data, merge: true };
}

// ---------- reading ----------

// Puts the keys back in the app's order; keys it has never seen go last.
function reorder(value, path, rank) {
  if (!isPlainObject(value)) return value;
  const place = (name) => rank.get(JSON.stringify([...path, name])) ?? Infinity;
  const out = {};
  Object.keys(value)
    .sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)))
    .forEach((name) => put(out, name, reorder(value[name], [...path, name], rank)));
  return out;
}

function ranks(order) {
  const rank = new Map();
  order.forEach((text, i) => {
    try {
      const path = JSON.parse(text);
      for (let n = 1; n <= path.length; n += 1) {
        const key = JSON.stringify(path.slice(0, n));
        if (!rank.has(key)) rank.set(key, i);
      }
    } catch {
      // A broken entry only loses its place.
    }
  });
  return rank;
}

// The saved leaves as [path, value], outer ones first so that nested ones win.
function leavesOf(fields) {
  const entries = [];
  for (const [path, leaf] of Object.entries(fields || {})) {
    try {
      entries.push([JSON.parse(path), JSON.parse(leaf)]);
    } catch {
      // Skip a broken entry instead of losing the whole value.
    }
  }
  return entries.sort((a, b) => a[0].length - b[0].length);
}

const has = (node, name) => Object.prototype.hasOwnProperty.call(node, name);
const isEmptyObject = (value) => isPlainObject(value) && Object.keys(value).length === 0;

// Puts one leaf into an object. An "empty object" leaf never wipes a full one.
function setLeaf(root, path, leaf) {
  let node = root;
  for (const name of path.slice(0, -1)) {
    if (!has(node, name) || !isPlainObject(node[name])) put(node, name, {});
    node = node[name];
  }
  const name = path[path.length - 1];
  if (isEmptyObject(leaf) && has(node, name) && isPlainObject(node[name])) return;
  put(node, name, leaf);
}

// A document saved as text or split into leaves (undefined = no value).
export function rebuildValue(data) {
  if (typeof data.s === "string") return data.s;
  const entries = leavesOf(data.f);
  if (entries.length === 0) return undefined;

  let root = {};
  for (const [path, leaf] of entries) {
    if (path.length === 0) {
      root = leaf;
      continue;
    }
    if (!isPlainObject(root)) root = {};
    setLeaf(root, path, leaf);
  }
  if (Array.isArray(data.o)) root = reorder(root, [], ranks(data.o));
  return JSON.stringify(root);
}

// Every kind of document. A value kept in one piece can have newer parts beside
// it, saved by a device that had not seen the piece yet: they go on top of it.
export async function decodeValue(data) {
  let text;
  if (typeof data.s === "string") text = data.s;
  else if (data.z) text = await gunzipText([data.z.toUint8Array()]);
  else return rebuildValue(data);
  const base = data.f ? parseObject(text) : null;
  if (!base) return text;
  for (const [path, leaf] of leavesOf(data.f)) {
    if (path.length > 0) setLeaf(base, path, leaf);
  }
  return JSON.stringify(base);
}
// END OF FILE: kv.js

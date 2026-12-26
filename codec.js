// codec.js - unified KV serialization shared by progress.js, backup.js, transfer.js, organize.js
import { deleteField } from "./firebase.js";

// Keep flattened map storage safely below Firestore's 20,000-entry index limit.
// Larger objects automatically fall back to raw string storage ({ k, s }) which uses 1 index entry.
export const MAX_FLATTEN_LEAVES = 400;
export const MAX_FLATTEN_BYTES = 500000;

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parsePlainObject(text) {
  if (typeof text !== "string") return null;
  if (text.length > MAX_FLATTEN_BYTES) return null;
  try {
    const value = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

// Flattens nested plain object into Map(JSON.stringify(path) -> JSON.stringify(leaf)).
// Returns null if leaf count exceeds limit (signaling caller to store raw string { k, s }).
export function flattenLimited(value, path = [], out = new Map(), limit = MAX_FLATTEN_LEAVES) {
  if (out.size > limit) return null;
  if (isPlainObject(value) && Object.keys(value).length > 0) {
    for (const name of Object.keys(value)) {
      const res = flattenLimited(value[name], [...path, name], out, limit);
      if (!res) return null;
    }
  } else {
    out.set(JSON.stringify(path), JSON.stringify(value));
    if (out.size > limit) return null;
  }
  return out;
}

function putProp(target, name, value) {
  Object.defineProperty(target, name, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}

// Reconstructs the original app localStorage string from a Firestore kv doc.
export function rebuildValue(data) {
  if (!data || typeof data !== "object") return undefined;
  if (typeof data.s === "string") return data.s;
  const entries = Object.entries(data.f || {})
    .map(([path, leaf]) => {
      try {
        return [JSON.parse(path), JSON.parse(leaf)];
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => a[0].length - b[0].length);

  if (entries.length === 0) return undefined;

  let root = {};
  for (const [path, leaf] of entries) {
    if (path.length === 0) {
      root = leaf;
      continue;
    }
    if (!isPlainObject(root)) root = {};
    let node = root;
    for (const name of path.slice(0, -1)) {
      if (!Object.prototype.hasOwnProperty.call(node, name) || !isPlainObject(node[name])) {
        putProp(node, name, {});
      }
      node = node[name];
    }
    putProp(node, path[path.length - 1], leaf);
  }
  return JSON.stringify(root);
}

// Builds a full non-merge kv doc for restore/import.
export function kvData(key, text) {
  const obj = parsePlainObject(text);
  if (!obj) return { k: key, s: text };
  const flat = flattenLimited(obj);
  if (!flat) return { k: key, s: text };
  return { k: key, f: Object.fromEntries(flat) };
}

// Builds an incremental merge write when a key changes from oldValue to newValue.
export function buildKvWrite(key, oldValue, newValue) {
  if (oldValue === newValue) return null;
  const newObj = parsePlainObject(newValue);
  if (!newObj) return { k: key, s: newValue, f: deleteField() };

  const after = flattenLimited(newObj);
  if (!after) {
    // Exceeds safe map leaf count -> store as single string (immune to 20,000-entry limit)
    return { k: key, s: newValue, f: deleteField() };
  }

  const oldObj = parsePlainObject(oldValue);
  const before = oldObj ? (flattenLimited(oldObj) || new Map()) : new Map();
  const changes = [];
  for (const [path, leaf] of after) {
    if (before.get(path) !== leaf) changes.push([path, leaf]);
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changes.push([path, deleteField()]);
  }
  if (changes.length === 0) return null;
  return { k: key, f: Object.fromEntries(changes), s: deleteField() };
}

// Safe Firestore document ID encoder for arbitrary localStorage keys.
export function keyId(key) {
  if (key === "") return "%";
  const id = encodeURIComponent(key);
  if (id === "." || id === ".." || /^__.*__$/.test(id)) {
    return id.replace(/\./g, "%2E").replace(/_/g, "%5F");
  }
  return id;
}

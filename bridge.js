// bridge.js - runs one study app in a locked iframe with its own storage
import { loadProgress, saveKey, removeKey, flushAll } from "./progress.js";
import { loadHtml } from "./store.js";
import { addLog } from "./app.js";

// NEVER add allow-same-origin here.
const SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox " +
  "allow-modals allow-downloads allow-forms";

let openCount = 0; // goes up on every close, so a late load is ignored
let current = null; // { uid, appId, frame }

// This function is copied into the app and runs there, before the app's code.
// It cannot use anything from outside itself.
function bridgeScript(entries) {
  "use strict";
  function send(message) {
    message.hub = 1;
    window.parent.postMessage(message, "*");
  }

  function makeStorage(map, report) {
    const methods = {
      getItem(key) {
        key = String(key);
        return map.has(key) ? map.get(key) : null;
      },
      setItem(key, value) {
        key = String(key);
        value = String(value);
        const oldValue = methods.getItem(key);
        if (oldValue === value) return;
        map.set(key, value);
        report("set", key, value, oldValue);
      },
      removeItem(key) {
        key = String(key);
        if (!map.has(key)) return;
        const oldValue = map.get(key);
        map.delete(key);
        report("remove", key, null, oldValue);
      },
      clear() {
        Array.from(map.keys()).forEach((key) => methods.removeItem(key));
      },
      key(index) {
        const keys = Array.from(map.keys());
        const i = Number(index) >>> 0;
        return i < keys.length ? keys[i] : null;
      }
    };
    const isMethod = (name) => Object.prototype.hasOwnProperty.call(methods, name);

    return new Proxy({}, {
      get(target, name) {
        if (typeof name === "symbol") return Reflect.get(target, name);
        if (isMethod(name)) return methods[name];
        if (name === "length") return map.size;
        if (map.has(name)) return map.get(name);
        return Reflect.get(target, name);
      },
      set(target, name, value) {
        if (typeof name !== "symbol") methods.setItem(name, value);
        return true;
      },
      has(target, name) {
        if (typeof name === "symbol") return false;
        return map.has(name) || isMethod(name) || name === "length";
      },
      deleteProperty(target, name) {
        if (typeof name !== "symbol") methods.removeItem(name);
        return true;
      },
      ownKeys() {
        return Array.from(map.keys());
      },
      getOwnPropertyDescriptor(target, name) {
        if (typeof name === "symbol" || !map.has(name)) return undefined;
        return { value: map.get(name), writable: true, enumerable: true, configurable: true };
      }
    });
  }

  const local = makeStorage(new Map(entries), (op, key, value, oldValue) => {
    send({ op, key, value, oldValue });
  });
  const session = makeStorage(new Map(), () => {});
  Object.defineProperty(window, "localStorage", { configurable: true, value: local });
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: session });

  // "#..." links only scroll inside the app.
  document.addEventListener("click", (event) => {
    const link = event.target && event.target.closest && event.target.closest("a[href], area[href]");
    if (!link) return;
    const href = link.getAttribute("href");
    if (href.charAt(0) !== "#") return;
    event.preventDefault();
    let id = href.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch (err) {
      // keep the text as it is
    }
    const target = document.getElementById(id) || document.getElementsByName(id)[0];
    if (target) target.scrollIntoView();
    else if (id === "" || id === "top") window.scrollTo(0, 0);
  }, true);

  window.addEventListener("error", (event) => {
    send({ op: "error", message: event.message + " (line " + event.lineno + ")" });
  });
  window.addEventListener("unhandledrejection", (event) => {
    send({ op: "error", message: String(event.reason) });
  });
}

// Puts the bridge before every app script.
function injectBridge(html, values) {
  const data = JSON.stringify(Object.entries(values)).replace(/</g, "\\u003c");
  const script = "<script>(" + bridgeScript.toString() + ")(" + data + ");</scr" + "ipt>";

  // Blank out comments (same length) so a "<head>" inside one is not used.
  const plain = html.replace(/<!--[\s\S]*?-->/g, (comment) => " ".repeat(comment.length));
  const head = /<head(?=[\s/>])[^>]*>/i.exec(plain);
  const firstScript = plain.search(/<script/i);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(plain);

  let at = 0;
  if (head && (firstScript === -1 || head.index < firstScript)) {
    at = head.index + head[0].length;
  } else if (doctype) {
    at = doctype[0].length;
  }
  return html.slice(0, at) + script + html.slice(at);
}

function onMessage(event) {
  if (!current || event.source !== current.frame.contentWindow) return;
  const data = event.data;
  if (!data || data.hub !== 1) return;
  const { uid, appId } = current;
  if (data.op === "error") {
    addLog("App error: " + String(data.message).slice(0, 500), null, true);
  } else if (typeof data.key !== "string") {
    return;
  } else if (data.op === "set" && typeof data.value === "string") {
    const oldValue = typeof data.oldValue === "string" ? data.oldValue : null;
    saveKey(uid, appId, data.key, data.value, oldValue);
  } else if (data.op === "remove") {
    removeKey(uid, appId, data.key);
  }
}

// Returns true when the app is on screen, false if it was closed while loading.
export async function openApp(uid, appId, container) {
  closeApp();
  const mine = openCount;
  // Progress and file must both be ready before the app can start.
  const [values, html] = await Promise.all([
    loadProgress(uid, appId),
    loadHtml(uid, appId)
  ]);
  if (mine !== openCount) return false;

  const frame = document.createElement("iframe");
  frame.className = "viewer-frame";
  frame.title = "Study app";
  frame.setAttribute("sandbox", SANDBOX);
  current = { uid, appId, frame };
  window.addEventListener("message", onMessage);
  frame.srcdoc = injectBridge(html, values);
  container.appendChild(frame);
  return true;
}

export function closeApp() {
  openCount += 1;
  window.removeEventListener("message", onMessage);
  if (current) current.frame.remove();
  current = null;
  flushAll();
}
// END OF FILE: bridge.js

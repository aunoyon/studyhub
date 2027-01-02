// bridge.js - runs one study app in a locked iframe with its own storage
import { loadProgress, saveKey, removeKey, flushAll } from "./progress.js";
import { loadHtml } from "./store.js";
import { addLog } from "./app.js";

// NEVER add allow-same-origin here.
const SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox " +
  "allow-modals allow-downloads allow-forms";
const ALLOW = "clipboard-write *; fullscreen *; autoplay *; web-share *";
const CLOSE_WAIT_MS = 250; // time for the app to save as it closes

const sessions = new Map(); // app window -> session, including closing ones
let current = null;
let closing = Promise.resolve();
let openCount = 0; // goes up on every close, so a late load is ignored
let onActivity = () => {};

// Called when you touch, type or scroll inside an app.
export function watchActivity(callback) {
  onActivity = callback;
}

// This function is copied into the app and runs there, before the app's code.
// It cannot use anything from outside itself.
function bridgeScript(boot) {
  "use strict";
  var host = window.parent;
  var token = boot.token;
  function send(message) {
    message.hub = 1;
    message.t = token;
    host.postMessage(message, "*");
  }
  send({ op: "boot" });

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

  const local = makeStorage(new Map(boot.values), (op, key, value, oldValue) => {
    send({ op: op, key: key, value: value, oldValue: oldValue });
  });
  const temp = makeStorage(new Map(boot.temp), (op, key, value) => {
    send({ op: "temp-" + op, key: key, value: value });
  });
  Object.defineProperty(window, "localStorage", { configurable: true, value: local });
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: temp });

  // A locked page may not use cookies or service workers, and asking for them
  // throws an error that would stop the app. These harmless stand-ins avoid it.
  try {
    void document.cookie;
  } catch (e) {
    const jar = new Map();
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => Array.from(jar, (pair) => pair[0] + "=" + pair[1]).join("; "),
      set: (text) => {
        const first = String(text).split(";")[0];
        const at = first.indexOf("=");
        if (at < 0) return;
        const name = first.slice(0, at).trim();
        if (/max-age\s*=\s*0|1970/i.test(text)) jar.delete(name);
        else jar.set(name, first.slice(at + 1).trim());
      }
    });
  }
  try {
    void navigator.serviceWorker;
  } catch (e) {
    const never = new Promise(() => {});
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller: null,
        ready: never,
        register: () => never,
        getRegistration: () => Promise.resolve(undefined),
        getRegistrations: () => Promise.resolve([]),
        addEventListener() {},
        removeEventListener() {}
      }
    });
  }

  // App "pages" made with pushState would take over the phone's Back button,
  // so they replace the current step instead. They are remembered here, so the
  // app's own "Back" button still works and never closes the app by mistake.
  const replaceStep = window.history.replaceState.bind(window.history);
  const realGo = window.history.go.bind(window.history);
  const lengthAtStart = window.history.length;
  const inPlace = (state, url) => {
    if (url === undefined || url === null) return replaceStep(state, "");
    const text = String(url);
    try {
      return replaceStep(state, "", text.charAt(0) === "#" ? "about:srcdoc" + text : text);
    } catch (e) {
      return replaceStep(state, "");
    }
  };
  const here = () => ({ state: window.history.state, url: window.location.href });
  const steps = [here()];
  let at = 0;
  window.history.pushState = (state, title, url) => {
    inPlace(state, url);
    at += 1;
    steps.length = at;
    steps.push(here());
  };
  window.history.replaceState = (state, title, url) => {
    inPlace(state, url);
    steps[at] = here();
  };
  const walk = (delta) => {
    const move = Math.trunc(Number(delta)) || 0;
    if (move === 0) return window.location.reload();
    const step = steps[at + move];
    if (!step) {
      // A "#page" the app opened itself is a real step. Anything else would
      // step out of the app, so nothing happens.
      if (window.location.hash && window.history.length > lengthAtStart) realGo(move);
      return undefined;
    }
    at += move;
    setTimeout(() => {
      const from = window.location.href;
      replaceStep(step.state, "", step.url);
      window.dispatchEvent(new PopStateEvent("popstate", { state: step.state }));
      if (step.url !== from) {
        window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: from, newURL: step.url }));
      }
    }, 0);
    return undefined;
  };
  window.history.go = walk;
  window.history.back = () => walk(-1);
  window.history.forward = () => walk(1);

  // "#..." links stay inside the app, web links open in the browser, and links
  // to other files do nothing (they would load Study Hub inside the app).
  document.addEventListener("click", (event) => {
    const link = event.target && event.target.closest && event.target.closest("a[href], area[href]");
    if (!link || link.hasAttribute("download")) return;
    const href = link.getAttribute("href");
    const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(href);
    const protocol = scheme ? scheme[1].toLowerCase() : "";
    const inside = href.charAt(0) === "#";
    const web = protocol === "http" || protocol === "https" || href.indexOf("//") === 0;
    if (!inside && protocol && !web) return; // mail, phone, data and so on
    const newTab = link.target && !/^_(self|top|parent)$/i.test(link.target);
    if (newTab && !inside) return;

    const act = () => {
      if (inside) window.location.replace("about:srcdoc" + href);
      else if (web) window.open(link.href, "_blank", "noopener");
    };
    let handled = false;
    const finish = () => { // runs after the app's own click handlers
      if (handled) return;
      handled = true;
      if (event.defaultPrevented) return;
      event.preventDefault();
      act();
    };
    const takeOver = () => { // the app stopped the event: finish() cannot run
      if (handled) return;
      handled = true;
      let cancelled = event.defaultPrevented;
      event.preventDefault();
      event.preventDefault = () => { cancelled = true; };
      setTimeout(() => { if (!cancelled) act(); }, 0);
    };
    for (const name of ["stopPropagation", "stopImmediatePropagation"]) {
      const real = event[name];
      event[name] = () => {
        takeOver();
        real.call(event);
      };
    }
    window.addEventListener("click", finish, { once: true });
  }, true);

  // A form sent nowhere reloads the page, as in a normal browser.
  window.addEventListener("submit", (event) => {
    const form = event.target;
    if (event.defaultPrevented || !form || String(form.method).toLowerCase() === "dialog") return;
    const action = form.getAttribute("action") || "";
    if (/^\s*(https?:)?\/\//i.test(action) || (form.target && form.target !== "_self")) return;
    event.preventDefault();
    window.location.reload();
  });

  // Tells Study Hub you are still studying (touch, typing, wheel, sound).
  let lastPing = 0;
  const active = () => {
    const now = Date.now();
    if (now - lastPing < 5000) return;
    lastPing = now;
    send({ op: "activity" });
  };
  for (const type of ["pointerdown", "keydown", "touchstart", "touchmove", "wheel", "input"]) {
    window.addEventListener(type, active, { capture: true, passive: true });
  }
  setInterval(() => {
    const media = Array.from(document.querySelectorAll("audio, video"));
    const talking = window.speechSynthesis && window.speechSynthesis.speaking;
    if (talking || media.some((m) => !m.paused && !m.ended && !m.muted)) active();
  }, 20000);

  // When Study Hub closes the app, let it save first.
  window.addEventListener("message", (event) => {
    if (event.source !== host || !event.data || event.data.hubClose !== token) return;
    event.stopImmediatePropagation();
    try {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    } catch (e) {
      // The events below still fire.
    }
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    send({ op: "closed" });
  });

  window.addEventListener("error", (event) => {
    if (event.message) send({ op: "error", message: event.message + " (line " + event.lineno + ")" });
  });
  window.addEventListener("unhandledrejection", (event) => {
    send({ op: "error", message: String(event.reason) });
  });
}

// Puts the bridge before every app script.
function injectBridge(html, boot) {
  const data = JSON.stringify(boot).replace(/</g, "\\u003c");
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

// ---------- the app on screen ----------

const newToken = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join("");

function makeFrame(session) {
  const frame = document.createElement("iframe");
  frame.className = "viewer-frame";
  frame.title = session.name;
  frame.setAttribute("sandbox", SANDBOX);
  frame.setAttribute("allow", ALLOW);
  session.token = newToken();
  session.booted = false;
  session.frame = frame;
  frame.srcdoc = injectBridge(session.html, {
    token: session.token,
    values: Array.from(session.values),
    temp: Array.from(session.temp)
  });
  return frame;
}

// The app reloaded itself (a "Restart" button). Its page still holds the old
// progress, so it is started again with the newest.
function restart(session) {
  const old = session.frame;
  sessions.delete(old.contentWindow);
  const frame = makeFrame(session);
  old.replaceWith(frame);
  sessions.set(frame.contentWindow, session);
}

function onMessage(event) {
  const session = sessions.get(event.source);
  const data = event.data;
  if (!session || !data || data.hub !== 1 || data.t !== session.token) return;

  if (data.op === "boot") {
    if (!session.booted) session.booted = true;
    else if (session === current) restart(session);
    return;
  }
  if (data.op === "closed") {
    if (session.finish) session.finish();
    return;
  }
  if (data.op === "activity") {
    if (session === current) onActivity();
    return;
  }
  if (data.op === "error") {
    addLog("App error in \"" + session.name + "\": " + String(data.message).slice(0, 500), null, true);
    return;
  }

  const { key, value } = data;
  if (typeof key !== "string") return;
  if (data.op === "set" && typeof value === "string") {
    session.values.set(key, value);
    saveKey(session.uid, session.appId, key, value, typeof data.oldValue === "string" ? data.oldValue : null);
  } else if (data.op === "remove") {
    session.values.delete(key);
    removeKey(session.uid, session.appId, key);
  } else if (data.op === "temp-set" && typeof value === "string") {
    session.temp.set(key, value);
  } else if (data.op === "temp-remove") {
    session.temp.delete(key);
  }
}

window.addEventListener("message", onMessage);

// Returns true when the app is on screen, false if it was closed while loading.
export async function openApp(uid, appId, name, container) {
  closeApp();
  const mine = openCount;
  await closing; // so progress saved while closing is loaded
  // Progress and file must both be ready before the app can start.
  const [values, html] = await Promise.all([
    loadProgress(uid, appId),
    loadHtml(uid, appId)
  ]);
  if (mine !== openCount) return false;

  current = { uid, appId, name, html, values: new Map(Object.entries(values)), temp: new Map() };
  const frame = makeFrame(current);
  container.appendChild(frame);
  sessions.set(frame.contentWindow, current);
  return true;
}

export function closeApp() {
  openCount += 1;
  const session = current;
  current = null;
  if (!session) {
    flushAll();
    return;
  }
  const frame = session.frame;
  const target = frame.contentWindow;
  frame.classList.add("hidden");
  closing = new Promise((resolve) => {
    let done = false;
    session.finish = () => {
      if (done) return;
      done = true;
      sessions.delete(target);
      frame.remove();
      flushAll();
      resolve();
    };
    if (target) target.postMessage({ hubClose: session.token }, "*");
    setTimeout(session.finish, CLOSE_WAIT_MS);
  });
}
// END OF FILE: bridge.js

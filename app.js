// app.js - sign in and out, install, updates and the log window
import { signInWithGoogle, signOutUser, watchAuth } from "./firebase.js";
import { $, openLayer, closeLayer } from "./ui.js";

const MAX_LOG = 200;

const loadingView = $("loadingView");
const loginView = $("loginView");
const homeView = $("homeView");
const installBtn = $("installBtn");
const updateBtn = $("updateBtn");
const signInBtn = $("signInBtn");
const signOutBtn = $("signOutBtn");
const copyUidBtn = $("copyUidBtn");
const authStatus = $("authStatus");
const userNameEl = $("userName");
const userEmailEl = $("userEmail");
const userUidEl = $("userUid");
const homeStatus = $("homeStatus");
const logBtn = $("logBtn");
const logBadge = $("logBadge");
const logModal = $("logModal");
const logOutput = $("logOutput");
const copyLogBtn = $("copyLogBtn");

// ---------- the log ----------

const logEntries = Array.isArray(window.__hubLogs) ? window.__hubLogs : [];
window.__hubLogs = logEntries;
let errorCount = logEntries.filter((entry) => entry.isError).length;
let logOpen = false;

function formatError(err) {
  if (!err) return "";
  if (typeof err === "string") return err;
  const parts = [];
  if (err.code) parts.push("[" + err.code + "]");
  parts.push(err.message || String(err));
  return parts.join(" ");
}

function renderLog() {
  logBadge.textContent = String(errorCount);
  logBadge.classList.toggle("hidden", errorCount === 0);
  if (!logOpen) return;
  logOutput.textContent = logEntries.length
    ? logEntries.map((e) => (e.times > 1 ? e.text + "\n(" + e.times + " times)" : e.text)).join("\n\n")
    : "No messages yet.";
}

export function addLog(message, err = null, isError = Boolean(err)) {
  const detail = formatError(err);
  const body = (isError ? "ERROR: " : "INFO: ") + message + (detail ? "\n" + detail : "");
  const last = logEntries[logEntries.length - 1];
  if (last && last.body === body) {
    last.times = (last.times || 1) + 1; // the same again: count it once
  } else {
    logEntries.push({ text: "[" + new Date().toLocaleTimeString() + "] " + body, body, isError, times: 1 });
    if (logEntries.length > MAX_LOG) logEntries.shift();
    if (isError) errorCount += 1;
  }
  renderLog();
}

function openLog() {
  if (logOpen) return;
  logOpen = true;
  renderLog();
  logModal.classList.remove("hidden");
  openLayer(() => {
    logOpen = false;
    logModal.classList.add("hidden");
  });
}

logBtn.addEventListener("click", openLog);
$("showLogBtn").addEventListener("click", openLog);
$("closeLogBtn").addEventListener("click", () => closeLayer());
logModal.addEventListener("click", (event) => {
  if (event.target === logModal) closeLayer();
});
$("clearLogBtn").addEventListener("click", () => {
  logEntries.length = 0;
  errorCount = 0;
  renderLog();
});

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.style.position = "fixed";
  helper.style.left = "-9999px";
  document.body.appendChild(helper);
  helper.focus();
  helper.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  helper.remove();
  return ok;
}

copyLogBtn.addEventListener("click", async () => {
  const ok = await copyText(logOutput.textContent);
  copyLogBtn.textContent = ok ? "Copied!" : "Copy failed";
  setTimeout(() => {
    copyLogBtn.textContent = "Copy";
  }, 1500);
});

window.addEventListener("error", (event) => {
  addLog(event.message || "Unexpected page error", event.error, true);
});
window.addEventListener("unhandledrejection", (event) => {
  addLog("Unhandled error", event.reason, true);
});

// ---------- online and offline ----------

function showNetwork() {
  $("netPill").classList.toggle("hidden", navigator.onLine);
}
window.addEventListener("online", () => {
  showNetwork();
  addLog("Internet connection is back");
});
window.addEventListener("offline", () => {
  showNetwork();
  addLog("You are offline. Changes are saved on this device and sync later.");
});
showNetwork();

// ---------- install and updates ----------

let installPrompt = null;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  installBtn.classList.remove("hidden");
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  installBtn.classList.add("hidden");
  addLog("Study Hub was installed as an app");
});
installBtn.addEventListener("click", async () => {
  if (!installPrompt) return;
  installBtn.disabled = true;
  try {
    await installPrompt.prompt();
    await installPrompt.userChoice;
  } catch (err) {
    addLog("Could not open the install window", err, true);
  } finally {
    installPrompt = null;
    installBtn.classList.add("hidden");
    installBtn.disabled = false;
  }
});

if ("serviceWorker" in navigator) {
  const wasControlled = Boolean(navigator.serviceWorker.controller);
  let registration = null;
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js", { scope: "./" })
      .then((result) => {
        registration = result;
      })
      .catch((err) => addLog("Could not turn on offline support", err, true));
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (wasControlled) updateBtn.classList.remove("hidden"); // not on the first visit
  });
  // The installed app can stay open for days, so look for updates when it returns.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && registration && navigator.onLine) {
      registration.update().catch(() => {});
    }
  });
}
updateBtn.addEventListener("click", () => window.location.reload());

// ---------- signing in and out ----------

function setStatus(element, message, type = "") {
  element.textContent = message;
  element.classList.toggle("error", type === "error");
  element.classList.toggle("success", type === "success");
}

function showView(name) {
  loadingView.classList.toggle("hidden", name !== "loading");
  loginView.classList.toggle("hidden", name !== "login");
  homeView.classList.toggle("hidden", name !== "home");
}

const SIGN_IN_PROBLEMS = {
  "auth/popup-blocked": "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.",
  "auth/popup-closed-by-user": "The sign-in window was closed before finishing. Tap the button to try again.",
  "auth/cancelled-popup-request": "",
  "auth/network-request-failed": "Could not reach Google. Check your internet and try again.",
  "auth/unauthorized-domain": "This website address is not authorized in Firebase yet.",
  "auth/web-storage-unsupported": "This browser blocks the storage that sign-in needs. Turn off private mode, or use Chrome.",
  "auth/operation-not-supported-in-this-environment": "Sign-in does not work inside this app. Open Study Hub in Chrome or Safari."
};

signInBtn.addEventListener("click", () => {
  signInBtn.disabled = true;
  setStatus(authStatus, "Opening Google sign-in window...");
  signInWithGoogle()
    .then(() => setStatus(authStatus, ""))
    .catch((err) => {
      addLog("Google sign-in failed", err, true);
      const known = SIGN_IN_PROBLEMS[err && err.code];
      setStatus(authStatus, known ?? "Sign-in did not work. Tap the Log button at the top to see why.", "error");
    })
    .finally(() => {
      signInBtn.disabled = false;
    });
});

copyUidBtn.addEventListener("click", async () => {
  const uid = userUidEl.textContent.trim();
  if (!uid) return;
  const ok = await copyText(uid);
  setStatus(homeStatus, ok ? "ID copied." : "Could not copy. Select and copy the ID above.", ok ? "success" : "error");
});

signOutBtn.addEventListener("click", () => {
  signOutBtn.disabled = true;
  setStatus(homeStatus, "Signing out...");
  signOutUser()
    .then(() => setStatus(homeStatus, ""))
    .catch((err) => {
      addLog("Sign-out failed", err, true);
      setStatus(homeStatus, "Could not sign out. Tap Log to see why.", "error");
    })
    .finally(() => {
      signOutBtn.disabled = false;
    });
});

renderLog();
showView("loading");

watchAuth((user) => {
  if (user) {
    userNameEl.textContent = user.displayName || "Google User";
    userEmailEl.textContent = user.email || "";
    userUidEl.textContent = user.uid;
    setStatus(authStatus, "");
    setStatus(homeStatus, "");
    showView("home");
  } else {
    userNameEl.textContent = "";
    userEmailEl.textContent = "";
    userUidEl.textContent = "";
    showView("login");
  }
});
// END OF FILE: app.js

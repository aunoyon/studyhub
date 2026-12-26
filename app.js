import { signInWithGoogle, signOutUser, watchAuth } from "./firebase.js";

const loadingView = document.getElementById("loadingView");
const loginView = document.getElementById("loginView");
const homeView = document.getElementById("homeView");

const signInBtn = document.getElementById("signInBtn");
const signOutBtn = document.getElementById("signOutBtn");
const copyUidBtn = document.getElementById("copyUidBtn");

const authStatus = document.getElementById("authStatus");
const userNameEl = document.getElementById("userName");
const userEmailEl = document.getElementById("userEmail");
const userUidEl = document.getElementById("userUid");
const homeStatus = document.getElementById("homeStatus");

const logBtn = document.getElementById("logBtn");
const logBadge = document.getElementById("logBadge");
const logModal = document.getElementById("logModal");
const logOutput = document.getElementById("logOutput");
const closeLogBtn = document.getElementById("closeLogBtn");
const copyLogBtn = document.getElementById("copyLogBtn");
const clearLogBtn = document.getElementById("clearLogBtn");

const logEntries = Array.isArray(window.__hubLogs) ? window.__hubLogs : [];
window.__hubLogs = logEntries;
let errorCount = logEntries.filter((entry) => entry.isError).length;

function formatTime() {
  return new Date().toLocaleTimeString();
}

function formatError(err) {
  if (!err) return "";
  if (typeof err === "string") return err;
  const parts = [];
  if (err.code) parts.push(`[${err.code}]`);
  if (err.message) parts.push(err.message);
  else parts.push(String(err));
  return parts.join(" ");
}

function updateLogUI() {
  if (errorCount > 0) {
    logBadge.textContent = String(errorCount);
    logBadge.classList.remove("hidden");
  } else {
    logBadge.textContent = "0";
    logBadge.classList.add("hidden");
  }

  if (logEntries.length === 0) {
    logOutput.textContent = "No messages yet.";
  } else {
    logOutput.textContent = logEntries.map((entry) => entry.text).join("\n\n");
  }
}

export function addLog(message, err = null, isError = Boolean(err)) {
  const detail = formatError(err);
  const label = isError ? "ERROR" : "INFO";
  const line = `[${formatTime()}] ${label}: ${message}${detail ? "\n" + detail : ""}`;
  logEntries.push({ text: line, isError });
  if (isError) errorCount += 1;
  updateLogUI();
}

function setStatus(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("error", isError);
}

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
  document.body.removeChild(helper);
  return ok;
}

function showView(viewName) {
  loadingView.classList.toggle("hidden", viewName !== "loading");
  loginView.classList.toggle("hidden", viewName !== "login");
  homeView.classList.toggle("hidden", viewName !== "home");
}

window.addEventListener("error", (event) => {
  addLog(event.message || "Unexpected page error", event.error, true);
});

window.addEventListener("unhandledrejection", (event) => {
  addLog("Unhandled error", event.reason, true);
});

logBtn.addEventListener("click", () => {
  updateLogUI();
  logModal.classList.remove("hidden");
});

closeLogBtn.addEventListener("click", () => {
  logModal.classList.add("hidden");
});

logModal.addEventListener("click", (event) => {
  if (event.target === logModal) {
    logModal.classList.add("hidden");
  }
});

copyLogBtn.addEventListener("click", async () => {
  const ok = await copyText(logOutput.textContent);
  copyLogBtn.textContent = ok ? "Copied!" : "Copy failed";
  setTimeout(() => {
    copyLogBtn.textContent = "Copy";
  }, 1500);
});

clearLogBtn.addEventListener("click", () => {
  logEntries.length = 0;
  errorCount = 0;
  updateLogUI();
});

signInBtn.addEventListener("click", () => {
  signInBtn.disabled = true;
  setStatus(authStatus, "Opening Google sign-in window...");

  signInWithGoogle()
    .then(() => {
      setStatus(authStatus, "");
    })
    .catch((err) => {
      addLog("Google sign-in failed", err, true);
      if (err && err.code === "auth/popup-blocked") {
        setStatus(authStatus, "Your browser blocked the sign-in popup. Please allow popups and try again.", true);
      } else if (err && err.code === "auth/popup-closed-by-user") {
        setStatus(authStatus, "Sign-in window was closed before finishing. Tap the button to try again.", true);
      } else if (err && err.code === "auth/unauthorized-domain") {
        setStatus(authStatus, "This website address is not authorized in Firebase yet.", true);
      } else {
        setStatus(authStatus, "Sign-in did not work. Tap the Log button at the top to see the error.", true);
      }
    })
    .finally(() => {
      signInBtn.disabled = false;
    });
});

copyUidBtn.addEventListener("click", async () => {
  const uid = userUidEl.textContent.trim();
  if (!uid) return;
  const ok = await copyText(uid);
  setStatus(homeStatus, ok ? "UID copied!" : "Could not copy automatically. Select and copy your UID above.", !ok);
});

signOutBtn.addEventListener("click", () => {
  signOutBtn.disabled = true;
  setStatus(homeStatus, "Signing out...");
  signOutUser()
    .then(() => {
      setStatus(homeStatus, "");
    })
    .catch((err) => {
      addLog("Sign-out failed", err, true);
      setStatus(homeStatus, "Could not sign out. Tap Log to see details.", true);
    })
    .finally(() => {
      signOutBtn.disabled = false;
    });
});

updateLogUI();
showView("loading");

watchAuth((user) => {
  if (user) {
    userNameEl.textContent = user.displayName || "Google User";
    userEmailEl.textContent = user.email || "";
    userUidEl.textContent = user.uid;
    setStatus(authStatus, "");
    setStatus(homeStatus, "");
    showView("home");
    addLog(`Signed in as ${user.displayName || user.email || user.uid}`, null, false);
  } else {
    userNameEl.textContent = "";
    userEmailEl.textContent = "";
    userUidEl.textContent = "";
    showView("login");
  }
});

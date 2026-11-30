"use strict";

const $ = (id) => document.getElementById(id);
let cfg = { vapidPublicKey: "" };

function log(...parts) {
  const el = $("log");
  const t = new Date().toLocaleTimeString("en-GB");
  el.textContent += `[${t}] ${parts.join(" ")}\n`;
  el.scrollTop = el.scrollHeight;
}

function setStatus(key, state, text) {
  const el = $(key);
  if (!el) return;
  el.className = "pill" + (state ? " " + state : "");
  el.textContent = text;
}

function b64urlToBytes(base64url) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/* ---------- 1. HTTPS / origin ---------- */
function checkOrigin() {
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const httpsOk = location.protocol === "https:" && window.isSecureContext;
  $("originInfo").textContent =
    `origin: ${location.origin}\nsecureContext: ${window.isSecureContext} · standalone: ${standalone}`;
  setStatus("s1", httpsOk ? "ok" : "err", httpsOk ? "HTTPS ✓" : "ناامن");
  log("origin", location.origin, "secure", window.isSecureContext, "standalone", standalone);
  return standalone;
}

/* ---------- 2. WSS echo ---------- */
let socket = null;

// Accepts "192.168.1.20", "192.168.1.20:8443", "wss://192.168.1.20:8443/" …
// A stray port here used to produce wss://<ip>:8443:8443/ which fails instantly.
function normalizeHost(raw) {
  return String(raw || "")
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .split("/")[0]
    .split("?")[0]
    .replace(/^\[|\]$/g, "")
    .split(":")[0]
    .trim();
}

async function fetchWithTimeout(url, options, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { cache: "no-store", signal: ctrl.signal, ...options });
  } finally {
    clearTimeout(timer);
  }
}

async function probeTls(host) {
  const url = `https://${host}:8443/`;
  log("tls probe", url);
  // (1) normal fetch: proves TLS + reachability + CORS
  try {
    const res = await fetchWithTimeout(url, {}, 6000);
    const text = (await res.text()).slice(0, 100).replace(/\s+/g, " ");
    log("tls probe ok", res.status, JSON.stringify(text));
    return { ok: true, status: res.status, cors: true };
  } catch (err) {
    log("tls probe (cors fetch) failed", err.name || "Error", err.message || "");
  }
  // (2) opaque no-cors fetch: needs no CORS headers, still needs a valid cert
  try {
    await fetchWithTimeout(url, { mode: "no-cors" }, 6000);
    log("tls probe ok (opaque — server sent no CORS headers)");
    return { ok: true, cors: false };
  } catch (err2) {
    log("tls probe failed", err2.name || "Error", err2.message || "");
    return { ok: false, name: err2.name || "Error" };
  }
}

function connectWss() {
  const host = normalizeHost($("wssHost").value);
  if (!host) return setStatus("s2", "err", "آدرس خالی");
  $("wssHost").value = host;
  localStorage.setItem("wssHost", host);
  const url = `wss://${host}:8443/`;
  if (socket) { try { socket.close(); } catch (_) {} socket = null; }
  setStatus("s2", "warn", "در حال اتصال…");
  $("wssHint").textContent = `تلاش روی ${url}`;
  log("wss connect", url);

  const t0 = performance.now();
  let settled = false;
  socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";

  // A silent hang is the usual symptom when TCP/TLS never completes.
  const watchdog = setTimeout(async () => {
    if (settled) return;
    settled = true;
    log("wss timeout after 8s — no open, no error");
    setStatus("s2", "err", "بی‌پاسخ (۸ ثانیه)");
    $("wssHint").textContent =
      "سرور جواب نداد. اول مطمئن شو دکمهٔ Start در اپ اندروید روشن است و آیفون روی همان Wi‑Fi است.";
    const tls = await probeTls(host);
    if (tls.ok) log("tls reachable but websocket never opened");
    try { socket.close(); } catch (_) {}
  }, 8000);

  socket.onopen = () => {
    settled = true;
    clearTimeout(watchdog);
    setStatus("s2", "warn", "باز شد");
    log("wss open");
    socket.send(JSON.stringify({ type: "hello", from: "pwa", ua: navigator.userAgent }));
    const bytes = new Uint8Array(640);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i & 0xff;
    socket.send(bytes);
  };
  socket.onmessage = (event) => {
    const text = typeof event.data === "string" ? event.data : `[binary ${event.data.byteLength}B]`;
    log("wss recv", text);
    if (typeof event.data === "string" && event.data.includes('"echo"')) {
      setStatus("s2", "ok", `OK · ${Math.round(performance.now() - t0)}ms`);
    }
  };
  socket.onerror = async () => {
    if (settled) return;
    settled = true;
    clearTimeout(watchdog);
    log("wss error (no detail exposed by WebKit) — running TLS probe");
    setStatus("s2", "warn", "بررسی TLS…");
    const tls = await probeTls(host);
    if (tls.ok) {
      setStatus("s2", "err", "TLS سالم · WS رد شد");
      $("wssHint").textContent =
        "گواهی معتبر است و به سرور رسیدیم، ولی WebSocket بسته شد. اشکال در لایهٔ WebSocket سرور است، نه در گواهی.";
      log("verdict: certificate trusted, server reachable over https → websocket layer");
    } else {
      setStatus("s2", "err", "TLS برقرار نشد");
      $("wssHint").textContent =
        `به https://${host}:8443/ نرسیدیم. اول همان آدرس را در Safari باز کن: اگر باز شد ولی اینجا نشد، IP اشتباه یا شبکهٔ متفاوت است؛ اگر باز نشد، Trust گواهی را چک کن.`;
      log("verdict: cannot reach https://" + host + ":8443 → cert trust or network");
    }
  };
  socket.onclose = (e) => {
    log("wss close", e.code, e.reason || "");
    if (!settled) {
      settled = true;
      clearTimeout(watchdog);
      log("wss closed before open — probing tls");
      probeTls(host);
    }
  };
}

/* ---------- 3. Microphone ---------- */
async function testMic() {
  setStatus("s3", "warn", "اجازه…");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    setStatus("s3", "err", err.name || "خطا");
    $("micHint").textContent = `${err.name}: ${err.message}`;
    log("mic error", err.name, err.message);
    return;
  }

  const track = stream.getAudioTracks()[0];
  const s = track.getSettings ? track.getSettings() : {};
  log("mic track", track.label, JSON.stringify(s));

  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  src.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);

  let peak = 0;
  const start = performance.now();
  setStatus("s3", "warn", "ضبط…");

  const tick = () => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    peak = Math.max(peak, rms);
    $("micBar").style.width = Math.min(100, rms * 500).toFixed(1) + "%";

    if (performance.now() - start < 3000) {
      requestAnimationFrame(tick);
      return;
    }
    $("micBar").style.width = "0%";
    track.stop();
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    const ok = peak > 0.002;
    setStatus("s3", ok ? "ok" : "err", ok ? `قله ${(peak * 100).toFixed(1)}%` : "سکوت");
    $("micHint").textContent = `peak ${(peak * 100).toFixed(1)}% · ${s.sampleRate || "?"} Hz · ${s.channelCount || "?"}ch`;
  };
  requestAnimationFrame(tick);
}

/* ---------- 4. Web Push ---------- */
async function enablePush() {
  if (!("serviceWorker" in navigator)) return setStatus("s4", "err", "بدون ServiceWorker");
  if (!("PushManager" in window)) {
    setStatus("s4", "err", "PushManager نیست");
    $("pushHint").textContent =
      "iOS فقط برای وب‌اپ نصب‌شده روی Home Screen پوش می‌دهد. با Share → Add to Home Screen اضافه کن، از آیکون باز کن و دوباره تلاش کن.";
    return;
  }
  if (!cfg.vapidPublicKey) return setStatus("s4", "err", "کلید VAPID نیست");

  const permission = await Notification.requestPermission();
  log("push permission", permission);
  if (permission !== "granted") return setStatus("s4", "err", permission);

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64urlToBytes(cfg.vapidPublicKey),
      });
    }
    $("subOut").value = JSON.stringify(sub.toJSON(), null, 2);
    setStatus("s4", "ok", "مشترک شد");
    $("pushHint").textContent = "اشتراک ساخته شد. با «کپی» بردار و برای من بفرست تا پوش تستی بفرستم.";
    log("subscribed", sub.endpoint.slice(0, 60) + "…");
  } catch (err) {
    setStatus("s4", "err", err.name || "خطا");
    $("pushHint").textContent = `${err.name}: ${err.message}`;
    log("subscribe error", err.name, err.message);
  }
}

async function localNotification() {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  await reg.showNotification("تست نوتیفیکیشن", {
    body: "این را روی صفحهٔ قفل ببین. اگر ظاهر شد، مسیر پوش باز است.",
    icon: "./icon-192.png",
    tag: "spike-local",
  });
  log("local notification shown");
}

/* ---------- boot ---------- */
(async function boot() {
  try {
    cfg = await (await fetch("./config.json", { cache: "no-store" })).json();
  } catch (err) {
    log("config load failed", err.message);
  }

  const standalone = checkOrigin();
  log("ua", navigator.userAgent);

  const host = localStorage.getItem("wssHost");
  if (host) $("wssHost").value = host;

  if ("serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
      log("sw registered", reg.scope, "controller", !!navigator.serviceWorker.controller);
    } catch (err) {
      log("sw register failed", err.message);
    }
  } else {
    log("no service worker support");
  }

  if (!standalone) {
    $("pushHint").textContent =
      "این صفحه در تب Safari باز است. برای تست پوش، Share → Add to Home Screen و سپس از آیکون باز کن.";
  }

  $("btnWss").addEventListener("click", connectWss);
  $("btnMic").addEventListener("click", testMic);
  $("btnPush").addEventListener("click", enablePush);
  $("btnLocal").addEventListener("click", localNotification);
  $("btnCopy").addEventListener("click", async () => {
    const value = $("subOut").value;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      log("subscription copied");
    } catch (_) {
      $("subOut").select();
      log("copy via clipboard API failed — selected text instead");
    }
  });
  $("btnCopyLog").addEventListener("click", async () => {
    const text = $("log").textContent;
    try {
      await navigator.clipboard.writeText(text);
      log("log copied");
    } catch (_) {
      log("log copy failed — select the log text manually");
    }
  });
})();

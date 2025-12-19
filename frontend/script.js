// =========================
// 1) NETWORK CANVAS
// =========================
(function network() {
  const canvas = document.getElementById("bgCanvas");
  const ctx = canvas.getContext("2d", { alpha: true });

  let w = 0,
    h = 0,
    dpr = 1;
  const rand = (a, b) => a + Math.random() * (b - a);

  const nodes = [];

  function seedNodes() {
    nodes.length = 0;
    const count = Math.floor(Math.max(50, Math.min(120, (w * h) / 19000)));
    for (let i = 0; i < count; i++) {
      nodes.push({
        x: rand(0, w),
        y: rand(0, h),
        vx: rand(-0.16, 0.16),
        vy: rand(-0.12, 0.12),
        r: rand(1.0, 2.1),
        p: rand(0, Math.PI * 2)
      });
    }
  }

  function resize() {
    dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seedNodes();
  }
  window.addEventListener("resize", resize);

  const pulses = [];

  function spawnPulse() {
    const a = nodes[(Math.random() * nodes.length) | 0];
    const b = nodes[(Math.random() * nodes.length) | 0];
    if (!a || !b) return;
    pulses.push({
      a,
      b,
      t: 0,
      speed: rand(0.006, 0.012)
    });
  }
  let lastPulse = 0;

  function draw(now) {
    ctx.clearRect(0, 0, w, h);

    for (const n of nodes) {
      n.x += n.vx;
      n.y += n.vy;
      n.p += 0.02;
      if (n.x < -30) n.x = w + 30;
      if (n.x > w + 30) n.x = -30;
      if (n.y < -30) n.y = h + 30;
      if (n.y > h + 30) n.y = -30;
    }

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x,
          dy = a.y - b.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 165) {
          const alpha = (1 - dist / 165) * 0.22;
          ctx.strokeStyle = `rgba(255,70,70,${alpha})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    for (const n of nodes) {
      const pulse = 0.6 + 0.4 * Math.sin(n.p);
      ctx.fillStyle = `rgba(255,90,90,${0.20 + pulse * 0.30})`;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r + pulse * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    if (now - lastPulse > 210) {
      lastPulse = now;
      spawnPulse();
      if (Math.random() < 0.30) spawnPulse();
    }

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.t += p.speed;
      if (p.t >= 1) {
        pulses.splice(i, 1);
        continue;
      }

      const x = p.a.x + (p.b.x - p.a.x) * p.t;
      const y = p.a.y + (p.b.y - p.a.y) * p.t;
      const glow = 0.65 * (1 - Math.abs(p.t - 0.5) * 1.6);

      ctx.fillStyle = `rgba(255,45,45,${0.10 + glow})`;
      ctx.beginPath();
      ctx.arc(x, y, 2.0 + glow * 3.0, 0, Math.PI * 2);
      ctx.fill();
    }

    requestAnimationFrame(draw);
  }

  resize();
  requestAnimationFrame(draw);
})();

function serviceIconImg(serviceName) {
  const n = String(serviceName || "").toLowerCase();
  if (n.includes("whatsapp")) return `<img class="serviceIconImg" src="./icons/whatsapp.png" alt="WhatsApp" />`;
  if (n.includes("facebook")) return `<img class="serviceIconImg" src="./icons/facebook.png" alt="Facebook" />`;
  return "";
}

// =========================
// 2) LOGIN BUBBLES
// =========================
let bubbleInterval = null;

(function bubbleSpawner() {
  const host = document.getElementById("smsBubbles");
  if (!host) return;

  const rint = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
  const rand = (a, b) => a + Math.random() * (b - a);

  function code(n) {
    let s = "";
    for (let i = 0; i < n; i++) s += String(rint(0, 9));
    return s;
  }

  const templates = [{
      lang: "en",
      dir: "ltr",
      make: () => `Your WhatsApp code ${code(6)}. Don't share this code with others.`
    },
    {
      lang: "en",
      dir: "ltr",
      make: () => `${code(6)} is your Microsoft account verification code.`
    },
    {
      lang: "en",
      dir: "ltr",
      make: () => `[TikTok] ${code(5)} is your verification code.`
    },
    {
      lang: "en",
      dir: "ltr",
      make: () => `${code(6)} is your Facebook code.`
    },
    {
      lang: "ar",
      dir: "rtl",
      make: () => `رمز واتساب الخاص بك هو ${code(6)}. لا تشارك هذا الرمز مع أي شخص.`
    },
    {
      lang: "ar",
      dir: "rtl",
      make: () => `رمز التحقق لحساب Microsoft هو ${code(6)}.`
    },
    {
      lang: "ar",
      dir: "rtl",
      make: () => `[TikTok] رمز التحقق هو ${code(5)}.`
    },
    {
      lang: "ar",
      dir: "rtl",
      make: () => `رمز فيسبوك الخاص بك هو ${code(6)}.`
    },
  ];

  function spawnOne() {
    const t = templates[Math.floor(Math.random() * templates.length)];
    const el = document.createElement("div");
    el.className = "sms-bubble";
    el.textContent = t.make();
    el.setAttribute("lang", t.lang);
    el.setAttribute("dir", t.dir);
    el.style.textAlign = (t.dir === "rtl") ? "right" : "left";

    const pad = 18;
    const maxW = 320;
    const isMobile = window.matchMedia("(max-width: 600px)").matches;

    const maxLeft = Math.max(pad, window.innerWidth - maxW - pad);
    const left = rand(pad, maxLeft);

    const card = document.getElementById("portalCard");
    const r = card ? card.getBoundingClientRect() : null;

    let top;
    if (isMobile && r) {
      const topMin = 70;
      const topMax = Math.max(topMin + 20, r.top - 24);
      const botMin = Math.min(window.innerHeight - 140, r.bottom + 24);
      const botMax = window.innerHeight - 80;

      const topSpace = topMax - topMin;
      const botSpace = botMax - botMin;

      const canTop = topSpace > 60;
      const canBot = botSpace > 60;

      if (canTop && canBot) top = (Math.random() < 0.5) ? rand(topMin, topMax) : rand(botMin, botMax);
      else if (canBot) top = rand(botMin, botMax);
      else if (canTop) top = rand(topMin, topMax);
      else top = rand(70, 140);
    } else {
      top = rand(window.innerHeight * 0.45, window.innerHeight * 0.82);
    }

    el.style.left = left + "px";
    el.style.top = top + "px";
    el.style.setProperty("--tail-left", (t.dir === "rtl" ? rint(220, 280) : rint(22, 56)) + "px");

    host.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  function spawnWave() {
    spawnOne();
    setTimeout(spawnOne, 700);
    setTimeout(spawnOne, 1400);
  }

  window.__bubbles = {
    start() {
      if (bubbleInterval) return;
      spawnWave();
      bubbleInterval = setInterval(spawnWave, 5000);
    },
    stop() {
      if (bubbleInterval) clearInterval(bubbleInterval);
      bubbleInterval = null;
      host.innerHTML = "";
    }
  };

  window.__bubbles.start();
})();

// =========================
// 3) APP LOGIC
// =========================
const API = window.location.hostname === 'localhost' ?
  "http://localhost:3001" :
  "YOUR_BACKEND_URL_HERE"; // ← Replace with your backend URL

const portalCard = document.getElementById("portalCard");
const smsLiveScreen = document.getElementById("smsLiveScreen");
const liveCustomerName = document.getElementById("liveCustomerName");
const liveBalance = document.getElementById("liveBalance");

const settingsBtn = document.getElementById("settingsBtn");
const settingsPanel = document.getElementById("settingsPanel");
const settingsCloseBtn = document.getElementById("settingsCloseBtn");
const settingsChangePwBtn = document.getElementById("settingsChangePwBtn");
const settingsPwMsg = document.getElementById("settingsPwMsg");

const topLogoutBtn = document.getElementById("topLogoutBtn");
const otpListBtn = document.getElementById("otpListBtn");
const otpListPanel = document.getElementById("otpListPanel");
const otpListCloseBtn = document.getElementById("otpListCloseBtn");
const otpListBody = document.getElementById("otpListBody");
const otpTotalEarnings = document.getElementById("otpTotalEarnings");

const loginView = document.getElementById("loginView");
const appView = document.getElementById("appView");
const out = document.getElementById("out");

const who = document.getElementById("who");
const statusLine = document.getElementById("statusLine");
const kickMsg = document.getElementById("kickMsg");

const loginMsg = document.getElementById("loginMsg");
const cooldownMsg = document.getElementById("cooldownMsg");
const loginBtn = document.getElementById("loginBtn");

const pwMsg = document.getElementById("pwMsg");
const changePwBtn = document.getElementById("changePwBtn");

const searchNumberInput = document.getElementById("searchNumber");
const searchBtn = document.getElementById("searchBtn");
const searchResults = document.getElementById("searchResults");

const btnGetNumber = document.getElementById("btnGetNumber");
const btnActiveNumber = document.getElementById("btnActiveNumber");
const getNumberBox = document.getElementById("getNumberBox");
const servicesOverview = document.getElementById("servicesOverview");

let pollTimer = null;
let cooldownTimer = null;
let cooldownUntil = 0;

let csrfToken = sessionStorage.getItem("csrfToken") || "";
let currentRole = "customer";

let activeNumber = null;
let activeRange = null;

function setOut(obj) {
  if (out) out.textContent = JSON.stringify(obj, null, 2);
}

function showLogin(message = "") {
  smsLiveScreen.classList.remove("show");
  portalCard.classList.remove("hidden");
  window.__bubbles?.start?.();

  settingsPanel.classList.remove("show");
  otpListPanel.classList.remove("show");

  if (appView) appView.classList.add("hidden");
  loginView.classList.remove("hidden");
  if (who) who.textContent = "";
  if (statusLine) statusLine.textContent = "";
  if (kickMsg) kickMsg.textContent = "";
  setOut({});
  loginMsg.textContent = message;
  cooldownMsg.textContent = "";
  document.getElementById("u").value = "";
  document.getElementById("p").value = "";
  stopPolling();
}

function showSmsLive(username) {
  portalCard.classList.remove("wide");
  portalCard.classList.add("hidden");
  smsLiveScreen.classList.add("show");
  liveCustomerName.textContent = username || "customer";
  window.__bubbles?.stop?.();
  stopPolling();
  refreshBalance();
  refreshOtpList();
}

function showAdmin(username) {
  portalCard.classList.add("wide");
  window.__bubbles?.stop?.();
  smsLiveScreen.classList.remove("show");
  portalCard.classList.remove("hidden");
  loginView.classList.add("hidden");
  appView.classList.remove("hidden");
  who.textContent = username;
  statusLine.textContent = "Admin session active ✅";
}

function showAfterLogin(username, role) {
  currentRole = role || "customer";
  if (role === "admin") {
    showAdmin(username);
    startPolling();
  } else {
    showSmsLive(username);
    refreshBalance();
    refreshActiveNumber();
    refreshServicesOverview();
    refreshOtpList();
  }
}

// Event Listeners
settingsBtn.addEventListener("click", () => settingsPanel.classList.add("show"));
settingsCloseBtn.addEventListener("click", () => settingsPanel.classList.remove("show"));
settingsPanel.addEventListener("click", (e) => {
  if (e.target === settingsPanel) settingsPanel.classList.remove("show");
});

otpListBtn.addEventListener("click", () => {
  otpListPanel.classList.add("show");
  refreshOtpList();
});
otpListCloseBtn.addEventListener("click", () => otpListPanel.classList.remove("show"));
otpListPanel.addEventListener("click", (e) => {
  if (e.target === otpListPanel) otpListPanel.classList.remove("show");
});

function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    const r = await fetch(API + "/me", {
      credentials: "include"
    });
    if (r.status === 401) {
      csrfToken = "";
      sessionStorage.removeItem("csrfToken");
      stopCooldownUI();
      showLogin("You were logged out because you logged in somewhere else.");
    }
  }, 4000);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function stopCooldownUI() {
  if (cooldownTimer) clearInterval(cooldownTimer);
  cooldownTimer = null;
  cooldownUntil = 0;
  cooldownMsg.textContent = "";
  loginBtn.disabled = false;
}

function startCooldownUI(nextAllowedAtMs) {
  stopCooldownUI();
  cooldownUntil = nextAllowedAtMs;
  loginBtn.disabled = true;

  const tick = () => {
    const now = Date.now();
    const remaining = Math.max(0, cooldownUntil - now);
    const sec = Math.ceil(remaining / 1000);

    if (sec <= 0) {
      stopCooldownUI();
      cooldownMsg.textContent = "You can login now.";
      return;
    }

    const mm = Math.floor(sec / 60);
    const ss = sec % 60;
    cooldownMsg.textContent = `Cooldown active. Try again in ${mm}:${String(ss).padStart(2, "0")}.`;
  };

  tick();
  cooldownTimer = setInterval(tick, 250);
}

async function post(path, body) {
  const headers = {
    "Content-Type": "application/json"
  };
  if (csrfToken) headers["X-CSRF-Token"] = csrfToken;

  const r = await fetch(API + path, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(body || {})
  });

  const data = await r.json().catch(() => ({}));

  if (r.status === 403 && data && data.error === "DISABLED" && path !== "/auth/login" && path !== "/auth/logout") {
    csrfToken = "";
    sessionStorage.removeItem("csrfToken");
    stopCooldownUI();
    try {
      settingsPanel.classList.remove("show");
    } catch {}
    try {
      otpListPanel.classList.remove("show");
    } catch {}
    showLogin("Your account is disabled. Please contact admin on Telegram.");
  }

  return {
    status: r.status,
    data
  };
}

async function get(path) {
  const r = await fetch(API + path, {
    credentials: "include"
  });
  const data = await r.json().catch(() => ({}));

  if (r.status === 403 && data && data.error === "DISABLED" && path !== "/auth/login" && path !== "/auth/logout") {
    csrfToken = "";
    sessionStorage.removeItem("csrfToken");
    stopCooldownUI();
    try {
      settingsPanel.classList.remove("show");
    } catch {}
    try {
      otpListPanel.classList.remove("show");
    } catch {}
    showLogin("Your account is disabled. Please contact admin on Telegram.");
  }

  return {
    status: r.status,
    data
  };
}

// Tabs (admin view)
function setActiveTab(id) {
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.tab === id));
  ["dashboardTab", "adminTab", "accountTab"].forEach(tabId => {
    const el = document.getElementById(tabId);
    if (el) el.classList.add("hidden");
  });
  const el = document.getElementById(id);
  if (el) el.classList.remove("hidden");
}
document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => setActiveTab(t.dataset.tab)));

// SHARED LOGOUT
async function doLogout(reason) {
  try {
    await post("/auth/logout", {});
  } catch (e) {}
  csrfToken = "";
  sessionStorage.removeItem("csrfToken");
  stopCooldownUI();
  settingsPanel.classList.remove("show");
  otpListPanel.classList.remove("show");
  showLogin(reason || "Logged out.");
}

topLogoutBtn?.addEventListener("click", () => doLogout("Logged out."));
document.getElementById("logoutBtn")?.addEventListener("click", () => doLogout("Logged out."));

// LOGIN
document.getElementById("loginBtn").addEventListener("click", async () => {
  loginMsg.textContent = "";
  cooldownMsg.textContent = "";
  if (kickMsg) kickMsg.textContent = "";
  if (statusLine) statusLine.textContent = "";

  const username = document.getElementById("u").value.trim();
  const password = document.getElementById("p").value;

  if (!username || !password) {
    loginMsg.textContent = "Please enter username and password.";
    return;
  }

  loginBtn.disabled = true;
  loginMsg.textContent = "Logging in...";

  const {
    status,
    data
  } = await post("/auth/login", {
    username,
    password
  });

  loginBtn.disabled = false;
  loginMsg.textContent = "";

  if (status === 200 && data.ok) {
    csrfToken = data.csrf_token || "";
    if (csrfToken) sessionStorage.setItem("csrfToken", csrfToken);
    stopCooldownUI();
    showAfterLogin(data.username, data.role);
    return;
  }

  if (status === 429 && data.error === "COOLDOWN") {
    const nextAllowed = data.next_allowed_at || (Date.now() + (data.wait_ms || 0));
    startCooldownUI(nextAllowed);
    return;
  }

  if (status === 403 && data.error === "DISABLED") {
    loginMsg.textContent = "Your account is disabled. Please contact admin on Telegram.";
    return;
  }

  loginMsg.textContent = "Wrong username or password.";
});

// =========================
// 4) BALANCE & OTP LIST FUNCTIONS
// =========================
async function refreshBalance() {
  if (currentRole !== "customer") return;
  const {
    status,
    data
  } = await get("/account/balance");
  if (status === 200 && data.ok) {
    liveBalance.textContent = String(data.balance_egp ?? 0);
  } else {
    liveBalance.textContent = "0";
  }
}

async function refreshOtpList() {
  if (currentRole !== "customer") return;
  const {
    status,
    data
  } = await get("/account/otp-list");
  if (status === 200 && data.ok) {
    renderOtpList(data.otps || []);
    const total = (data.otps || []).reduce((sum, otp) => sum + (Number(otp.price_egp) || 0), 0);
    otpTotalEarnings.textContent = total;
  } else {
    otpListBody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:20px;">No OTPs received yet.</td></tr>`;
    otpTotalEarnings.textContent = "0";
  }
}

function renderOtpList(otps) {
  if (!otpListBody) return;

  if (!otps || otps.length === 0) {
    otpListBody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:20px;">No OTPs received yet.</td></tr>`;
    return;
  }

  let html = "";
  for (const otp of otps) {
    const date = new Date(otp.created_at);
    const dateStr = date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });

    html += `
          <tr>
            <td>${dateStr}</td>
            <td><span class="glowRedText">${otp.otp_code || ''}</span></td>
            <td>${otp.phone || ''}</td>
            <td>${otp.service_name || ''}</td>
            <td>${otp.range_code || ''}</td>
            <td style="color:#7CFFA2;">${Number(otp.price_egp || 0)} LE</td>
          </tr>
        `;
  }
  otpListBody.innerHTML = html;
}

// Balance (Settings panel)
settingsChangePwBtn?.addEventListener("click", async () => {
  const current = document.getElementById("settingsCurrentPw").value;
  const newPw = document.getElementById("settingsNewPw").value;

  if (!current || !newPw) {
    settingsPwMsg.textContent = "Please fill both fields";
    settingsPwMsg.className = "msg bad";
    return;
  }

  if (newPw.length < 8) {
    settingsPwMsg.textContent = "New password must be at least 8 characters";
    settingsPwMsg.className = "msg bad";
    return;
  }

  settingsChangePwBtn.disabled = true;
  settingsPwMsg.textContent = "Changing password...";
  settingsPwMsg.className = "msg muted";

  const {
    status,
    data
  } = await post("/account/settings/change-password", {
    currentPw: current,
    newPw: newPw
  });

  settingsChangePwBtn.disabled = false;

  if (status === 200 && data.ok) {
    settingsPwMsg.textContent = "Password changed successfully! You will be logged out.";
    settingsPwMsg.className = "msg ok";
    document.getElementById("settingsCurrentPw").value = "";
    document.getElementById("settingsNewPw").value = "";

    setTimeout(() => {
      doLogout("Password changed. Please login again.");
    }, 1500);
  } else {
    settingsPwMsg.textContent = "Failed: " + (data.error || "Unknown error");
    settingsPwMsg.className = "msg bad";
  }
});

// Account tab password change
changePwBtn?.addEventListener("click", async () => {
  const current = document.getElementById("currentPw").value;
  const newPw = document.getElementById("newPw").value;

  if (!current || !newPw) {
    pwMsg.textContent = "Please fill both fields";
    pwMsg.className = "msg bad";
    return;
  }

  if (newPw.length < 8) {
    pwMsg.textContent = "New password must be at least 8 characters";
    pwMsg.className = "msg bad";
    return;
  }

  changePwBtn.disabled = true;
  pwMsg.textContent = "Changing password...";
  pwMsg.className = "msg muted";

  const {
    status,
    data
  } = await post("/account/change-password", {
    current_password: current,
    new_password: newPw
  });

  changePwBtn.disabled = false;

  if (status === 200 && data.ok) {
    pwMsg.textContent = "Password changed successfully! You will be logged out.";
    pwMsg.className = "msg ok";
    document.getElementById("currentPw").value = "";
    document.getElementById("newPw").value = "";

    setTimeout(() => {
      doLogout("Password changed. Please login again.");
    }, 1500);
  } else {
    pwMsg.textContent = "Failed: " + (data.error || "Unknown error");
    pwMsg.className = "msg bad";
  }
});

// =========================
// 5) CUSTOMER: GET NUMBER FLOW
// =========================
async function refreshServicesOverview() {
  if (currentRole !== "customer") return;
  const {
    status,
    data
  } = await get("/numbers/services");
  if (status !== 200 || !data.ok) return;

  servicesOverview.innerHTML = "";
  for (const s of data.services) {
    const line = document.createElement("div");
    line.className = "serviceLine";
    line.innerHTML = `
          <div class="serviceNameWrap">
            <div class="greenDot"></div>
            <span class="serviceLabel">
              ${serviceIconImg(s.name)}
              <span>${s.name}</span>
            </span>
          </div>
          <div>${s.available} numbers</div>
        `;
    servicesOverview.appendChild(line);
  }
}

function renderNoNumberState() {
  getNumberBox.innerHTML = `
        <div class="getStepTitle">No number yet.</div>
        <div>Press <span class="glowRedText">Get number</span> to start.</div>
      `;
}

function renderActiveNumberBox() {
  if (!activeNumber) {
    renderNoNumberState();
    return;
  }

  const price = (activeNumber.price_egp != null) ? Number(activeNumber.price_egp) : null;

  getNumberBox.innerHTML = `
        <div class="getStepTitle">📊 Your Active Number</div>
        <div>☎️ <b>Number:</b> ${activeNumber.phone}</div>
        <div>🌍 <b>Country:</b> ${activeNumber.country_name}</div>
        <div>🛠️ <b>Service:</b> ${activeNumber.service_name}</div>
        <div>🏷️ <b>Range:</b> ${activeNumber.range_label || "-"}</div>
        <div>💵 <b>Price:</b> <span class="glowRedText">${price == null ? "-" : (price + " LE")}</span></div>
        <div>🔑 <b>Your OTP:</b> <span class="glowRedText">${activeNumber.otp_status || "pending"}...</span></div>
        <div class="resultNote" style="margin-top:8px;">
          This number stays active until you change it.
        </div>
      `;
}

async function refreshActiveNumber() {
  if (currentRole !== "customer") return;
  const {
    status,
    data
  } = await get("/numbers/active");
  if (status !== 200 || !data.ok) {
    activeNumber = null;
    activeRange = null;
  } else {
    activeNumber = data.number;
    activeRange = data.number ? {
      id: data.number.range_id,
      label: data.number.range_label,
      price_egp: data.number.price_egp
    } : null;
  }

  if (activeNumber) {
    searchNumberInput.value = activeNumber.phone + "  — Receiving OTP…";
    renderActiveNumberBox();
  } else {
    searchNumberInput.value = "";
    renderNoNumberState();
    searchResults.innerHTML = `
          <div class="resultTitle">No active number.</div>
          <div class="resultNote">Create a number first on the left.</div>
        `;
  }
}

btnActiveNumber.addEventListener("click", () => {
  renderActiveNumberBox();
});

btnGetNumber.addEventListener("click", async () => {
  if (currentRole !== "customer") return;

  // Step 1: choose service
  const {
    status,
    data
  } = await get("/numbers/services");
  if (status !== 200 || !data.ok) {
    getNumberBox.innerHTML = `<div class="getStepTitle">Error.</div><div>Could not load services.</div>`;
    return;
  }

  if (!data.services.length) {
    getNumberBox.innerHTML = `<div class="getStepTitle">No services.</div><div>No numbers configured yet.</div>`;
    return;
  }

  getNumberBox.innerHTML = `
        <div class="getStepTitle">Please select a service</div>
        <div class="choiceRow" id="serviceChoices"></div>
      `;
  const host = document.getElementById("serviceChoices");
  data.services.forEach(s => {
    const btn = document.createElement("button");
    btn.className = "choiceBtn";
    btn.innerHTML = `
          <span>${s.name} (${s.available} numbers)</span>
          <span style="opacity:.65;">➡</span>
        `;
    btn.dataset.serviceId = s.id;
    btn.dataset.serviceName = s.name;
    host.appendChild(btn);
  });

  host.addEventListener("click", onServiceClick, {
    once: true
  });
});

async function onServiceClick(e) {
  const btn = e.target.closest(".choiceBtn");
  if (!btn) return;

  const serviceId = btn.dataset.serviceId;
  const serviceName = btn.dataset.serviceName || btn.textContent.split("(")[0].trim();

  // Step 2: choose country
  const {
    status,
    data
  } = await get(`/numbers/countries?service_id=${encodeURIComponent(serviceId)}`);
  if (status !== 200 || !data.ok) {
    getNumberBox.innerHTML = `<div class="getStepTitle">Error.</div><div>Could not load countries.</div>`;
    return;
  }

  if (!data.countries.length) {
    getNumberBox.innerHTML = `
          <div class="getStepTitle">No countries.</div>
          <div>No numbers available for ${serviceName}.</div>
        `;
    return;
  }

  getNumberBox.innerHTML = `
        <div class="getStepTitle">Select a country for ${serviceName}</div>
        <div class="choiceRow" id="countryChoices"></div>
      `;
  const host = document.getElementById("countryChoices");
  data.countries.forEach(c => {
    const b = document.createElement("button");
    b.className = "choiceBtn";
    b.innerHTML = `
          <span>${c.name} (${c.available} numbers)</span>
          <span style="opacity:.65;">➡</span>
        `;
    b.dataset.countryId = c.id;
    b.dataset.countryName = c.name;
    b.dataset.serviceId = serviceId;
    b.dataset.serviceName = serviceName;
    host.appendChild(b);
  });

  host.addEventListener("click", onCountryClick, {
    once: true
  });
}

async function onCountryClick(e) {
  const btn = e.target.closest(".choiceBtn");
  if (!btn) return;

  const serviceId = Number(btn.dataset.serviceId);
  const countryId = Number(btn.dataset.countryId);
  const countryName = btn.dataset.countryName || "Country";

  // Step 3: choose range (inside country)
  const {
    status,
    data
  } = await get(`/numbers/ranges?country_id=${encodeURIComponent(countryId)}`);
  if (status !== 200 || !data.ok) {
    getNumberBox.innerHTML = `<div class="getStepTitle">Error.</div><div>Could not load ranges.</div>`;
    return;
  }

  if (!data.ranges.length) {
    getNumberBox.innerHTML = `
          <div class="getStepTitle">No ranges.</div>
          <div>No ranges available for ${countryName}.</div>
        `;
    return;
  }

  getNumberBox.innerHTML = `
        <div class="getStepTitle">Select a range for ${countryName}</div>
        <div class="choiceRow" id="rangeChoices"></div>
        <div class="resultNote" style="margin-top:6px;">Ranges show price in LE.</div>
      `;

  const host = document.getElementById("rangeChoices");
  data.ranges.forEach(r => {
    const rangeLabel = `${r.country_name || countryName}-${r.code}`;
    const price = (r.price_egp != null) ? Number(r.price_egp) : 0;

    const b = document.createElement("button");
    b.className = "choiceBtn";
    b.innerHTML = `
          <span>${rangeLabel}</span>
          <span class="priceTag">${price} LE</span>
        `;
    b.dataset.serviceId = serviceId;
    b.dataset.countryId = countryId;
    b.dataset.rangeId = r.id;
    b.dataset.rangeLabel = rangeLabel;
    b.dataset.priceEgp = price;
    host.appendChild(b);
  });

  host.addEventListener("click", onRangeClick, {
    once: true
  });
}

async function onRangeClick(e) {
  const btn = e.target.closest(".choiceBtn");
  if (!btn) return;

  const serviceId = Number(btn.dataset.serviceId);
  const countryId = Number(btn.dataset.countryId);
  const rangeId = Number(btn.dataset.rangeId);

  const rangeLabel = btn.dataset.rangeLabel || "";
  const priceEgp = Number(btn.dataset.priceEgp || 0);

  getNumberBox.innerHTML = `
        <div class="getStepTitle">Receiving number…</div>
        <div>Please wait a moment while we pick a random number for you.</div>
        <div class="resultNote" style="margin-top:8px;">Selected: <span class="glowRedText">${rangeLabel}</span> • ${priceEgp} LE</div>
      `;

  const {
    status,
    data
  } = await post("/numbers/allocate", {
    service_id: serviceId,
    country_id: countryId,
    range_id: rangeId
  });

  if (status === 404 && data.error === "NO_NUMBERS") {
    getNumberBox.innerHTML = `
          <div class="getStepTitle">No numbers available.</div>
          <div>Please try another range/country/service.</div>
        `;
    await refreshServicesOverview();
    return;
  }

  if (status !== 200 || !data.ok) {
    getNumberBox.innerHTML = `
          <div class="getStepTitle">Error.</div>
          <div>Failed to allocate number.</div>
        `;
    return;
  }

  activeNumber = data.number;
  activeRange = {
    id: data.number.range_id,
    label: data.number.range_label,
    price_egp: data.number.price_egp
  };

  searchNumberInput.value = activeNumber.phone + "  — Receiving OTP…";
  renderActiveNumberBox();
  await refreshServicesOverview();
}

// CHECK OTP (with new credit system)
async function runCheckOtp() {
  if (!activeNumber) {
    searchResults.innerHTML = `
          <div class="resultTitle">No active number.</div>
          <div class="resultNote">Create a number first, then press <span class="glowRedText" style="font-size:11px;">Check</span>.</div>
        `;
    return;
  }

  searchResults.innerHTML = `
        <div class="resultTitle glowRedText">Checking ${activeNumber.phone}…</div>
        <div class="resultNote">Please wait.</div>
      `;

  const {
    status,
    data
  } = await get("/otp/check");

  if (status === 200 && data.ok) {
    const picked = data.picked_code || null;
    const providerStatus = data.provider_status ? String(data.provider_status) : "-";
    const hasOtp = data.has_otp || false;
    const credited = data.credited || false;
    const duplicateOtp = data.duplicate_otp || false;
    const price = data.price_egp || 0;

    let codesHtml = '';

    if (picked && hasOtp) {
      if (credited) {
        codesHtml = `<div class="resultNote copy-otp" style="color: #7CFFA2; text-shadow: 0 0 10px #7CFFA2; cursor: pointer;" data-otp="${picked}">
              <b>✓ CREDITED: ${picked}</b><br/>
              <small>+${price} LE added to your balance!</small>
            </div>`;
      } else if (duplicateOtp) {
        codesHtml = `<div class="resultNote" style="color: var(--bad);">
              <b>OTP already received by another user: ${picked}</b><br/>
              <small>This OTP was already credited to someone else.</small>
            </div>`;
      } else if (data.message && data.message.includes("already received credit")) {
        codesHtml = `<div class="resultNote copy-otp" style="color: #ffcc00; cursor: pointer;" data-otp="${picked}">
              OTP Found: <b>${picked}</b><br/>
              <small>You already received credit for this OTP.</small>
            </div>`;
      } else {
        codesHtml = `<div class="resultNote copy-otp" style="color: #00ff00; cursor: pointer;" data-otp="${picked}">
              OTP Found: <b>${picked}</b><br/>
              <small>${data.message || "Checking credit eligibility..."}</small>
            </div>`;
      }
    } else if (data.already_had_otp && data.previous_status !== 'pending') {
      codesHtml = `<div class="resultNote copy-otp" style="cursor: pointer;" data-otp="${data.previous_status}">
            OTP Already Received: <b>${data.previous_status}</b><br/>
            <small>${data.message || ""}</small>
          </div>`;
    } else {
      codesHtml = `<div class="resultNote">No new OTP code found yet.</div>`;
    }

    const mainHtml = (picked && hasOtp && credited) ?
      `<div class="resultTitle" style="color: #7CFFA2;">✅ OTP Credited!</div>` :
      picked ?
      `<div class="resultTitle">${duplicateOtp ? "❌ Duplicate OTP" : "OTP Found"}</div>` :
      `<div class="resultTitle">Waiting for OTP…</div>`;

    searchResults.innerHTML = `
          ${mainHtml}
          <div class="resultNote">
            Range: <span class="glowRedText">${activeNumber.range_label || activeNumber.range_code || ""}</span>
            • Provider status: <span class="glowRedText">${providerStatus}</span>
          </div>
          ${codesHtml}
        `;

    // Add click event to copy OTP
    if (picked && hasOtp && (credited || data.message?.includes("already received credit") || data.already_had_otp)) {
      setTimeout(() => {
        const otpElements = searchResults.querySelectorAll('.copy-otp');
        otpElements.forEach(element => {
          element.addEventListener('click', function() {
            const otpText = this.getAttribute('data-otp') ||
              this.querySelector('b')?.textContent ||
              '';

            if (!otpText) return;

            copyToClipboard(otpText, this);
          });

          element.addEventListener('mouseenter', function() {
            this.style.opacity = '0.8';
            this.style.transform = 'scale(1.02)';
          });

          element.addEventListener('mouseleave', function() {
            this.style.opacity = '1';
            this.style.transform = 'scale(1)';
          });
        });
      }, 50);
    }

    // If OTP was credited, refresh balance and OTP list
    if (credited) {
      await refreshBalance();
      await refreshOtpList();

      // Update the activeNumber object
      activeNumber.otp_status = picked;
      activeNumber.has_otp = true;

      // Also update the UI in the number info section
      const otpStatusEl = document.querySelector('#otp-status-display');
      if (otpStatusEl) {
        otpStatusEl.textContent = picked;
        otpStatusEl.classList.add('glowRedText');

        otpStatusEl.style.cursor = 'pointer';
        otpStatusEl.title = 'Click to copy OTP';
        otpStatusEl.setAttribute('data-otp', picked);
        otpStatusEl.addEventListener('click', function() {
          const otpText = this.getAttribute('data-otp');
          if (otpText) {
            copyToClipboard(otpText, this);
          }
        });
      }
    }

    return;
  }

  if (status === 400 && data.error === "NO_SMS_API_URL") {
    searchResults.innerHTML = `
          <div class="resultTitle">OTP API not set for this range.</div>
          <div class="resultNote">Please contact admin.</div>
        `;
    return;
  }

  if (status === 404 && data.error === "NO_ACTIVE_NUMBER") {
    searchResults.innerHTML = `
          <div class="resultTitle">No active number.</div>
          <div class="resultNote">Create a number first.</div>
        `;
    return;
  }

  if (status === 409 && data.error === "DUPLICATE_OTP") {
    searchResults.innerHTML = `
          <div class="resultTitle">OTP Already Used</div>
          <div class="resultNote" style="color: var(--bad);">
            This OTP was already received by another user and cannot be credited again.
          </div>
        `;
    return;
  }

  const msg = data && data.error ? data.error : "Failed";
  searchResults.innerHTML = `
        <div class="resultTitle">Check failed.</div>
        <div class="resultNote">Error: <span class="glowRedText">${msg}</span></div>
      `;
}

// Copy to clipboard function
function copyToClipboard(text, element) {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(() => {
      showCopySuccess(element);
    }).catch(err => {
      console.error('Clipboard API failed, using fallback:', err);
      copyFallback(text, element);
    });
  } else {
    copyFallback(text, element);
  }
}

function copyFallback(text, element) {
  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.style.position = 'fixed';
  textArea.style.left = '-999999px';
  textArea.style.top = '-999999px';
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();

  try {
    const successful = document.execCommand('copy');
    if (successful) {
      showCopySuccess(element);
    } else {
      showCopyError('Failed to copy. Please select and copy manually.');
    }
  } catch (err) {
    console.error('Fallback copy failed:', err);
    showCopyError('Failed to copy. Please select and copy manually.');
  }

  document.body.removeChild(textArea);
}

function showCopySuccess(element) {
  const originalHTML = element.innerHTML;
  const originalColor = element.style.color;
  const originalShadow = element.style.textShadow;

  element.innerHTML = originalHTML.replace(/\b\d+\b/g, '✓ Copied!');
  element.style.color = '#ffff00';
  element.style.textShadow = '0 0 15px #ffff00';

  showNotification('OTP copied to clipboard!', 'success');

  setTimeout(() => {
    element.innerHTML = originalHTML;
    element.style.color = originalColor;
    element.style.textShadow = originalShadow;
  }, 1500);
}

function showCopyError(message) {
  showNotification(message, 'error');
}

function showNotification(message, type = 'info') {
  const existing = document.querySelector('.notification-toast');
  if (existing) {
    existing.remove();
  }

  const notification = document.createElement('div');
  notification.className = `notification-toast notification-${type}`;
  notification.textContent = message;
  document.body.appendChild(notification);

  setTimeout(() => {
    notification.style.animation = 'slideOut 0.3s ease-out';
    setTimeout(() => {
      if (notification.parentNode) {
        notification.parentNode.removeChild(notification);
      }
    }, 300);
  }, 3000);

  notification.addEventListener('click', function() {
    this.style.animation = 'slideOut 0.3s ease-out';
    setTimeout(() => {
      if (this.parentNode) {
        this.parentNode.removeChild(this);
      }
    }, 300);
  });
}

searchBtn.addEventListener("click", runCheckOtp);
searchNumberInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") runCheckOtp();
});

// =========================
// 6) ADMIN PANEL (Partial - Main Functions)
// =========================

// Helpers
function setMsg(el, text, kind) {
  if (!el) return;
  el.className = "msg " + (kind || "muted");
  el.textContent = text || "";
}

function fillSelect(el, options, placeholder) {
  if (!el) return;
  el.innerHTML = "";
  if (placeholder) {
    const op = document.createElement("option");
    op.value = "";
    op.textContent = placeholder;
    op.disabled = true;
    op.selected = true;
    el.appendChild(op);
  }
  (options || []).forEach(o => {
    const op = document.createElement("option");
    op.value = String(o.value);
    op.textContent = o.label;
    el.appendChild(op);
  });
}

// =========================
// 7) PUBLIC CHAT & SAVER
// =========================
const chatBtn = document.getElementById("chatBtn");
const adminChatBtn = document.getElementById("adminChatBtn");
const chatPanel = document.getElementById("chatPanel");
const chatCloseBtn = document.getElementById("chatCloseBtn");
const chatMessages = document.getElementById("chatMessages");
const chatInput = document.getElementById("chatInput");
const chatSendBtn = document.getElementById("chatSendBtn");
const chatImageBtn = document.getElementById("chatImageBtn");
const chatImageInput = document.getElementById("chatImageInput");

const chatAdminControls = document.getElementById("chatAdminControls");
const chatToggleBtn = document.getElementById("chatToggleBtn");
const chatClearBtn = document.getElementById("chatClearBtn");

let chatAfterId = 0;
let chatPollTimer = null;
let chatEnabled = true;

function openChat() {
  if (!csrfToken) return;
  chatPanel?.classList.add("show");
  chatPanel?.setAttribute("aria-hidden", "false");
  if (chatMessages) chatMessages.innerHTML = "";
  chatAfterId = 0;
  startChatPolling();
}

function closeChat() {
  chatPanel?.classList.remove("show");
  chatPanel?.setAttribute("aria-hidden", "true");
  stopChatPolling();
}

function stopChatPolling() {
  if (chatPollTimer) clearInterval(chatPollTimer);
  chatPollTimer = null;
}

function startChatPolling() {
  stopChatPolling();
  loadChatState();
  tickChat();
  chatPollTimer = setInterval(tickChat, 1500);
}

async function loadChatState() {
  const {
    status,
    data
  } = await get("/chat/state");
  if (status === 200 && data.ok) {
    chatEnabled = !!data.enabled;
    if (chatAdminControls) chatAdminControls.classList.toggle("show", currentRole === "admin");
    if (currentRole === "admin" && chatToggleBtn) {
      chatToggleBtn.textContent = chatEnabled ? "Stop chat" : "Start chat";
    }
    if (currentRole !== "admin") {
      const disabled = (!chatEnabled) || !!data.muted;
      chatSendBtn.disabled = disabled;
      chatImageBtn.disabled = disabled;
      chatInput.disabled = disabled;
      if (disabled && chatInput) {
        chatInput.placeholder = data.muted ? "You are muted by admin." : "Chat is stopped by admin.";
      } else if (chatInput) {
        chatInput.placeholder = "Write a message...";
      }
    }
  }
}

function formatTime(ts) {
  try {
    const d = new Date(Number(ts || 0));
    return d.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return "";
  }
}

function appendMessage(msg) {
  if (!chatMessages) return;

  const wrap = document.createElement("div");
  wrap.className = "chatMsg";

  const name = document.createElement("div");
  name.className = "chatName";
  name.style.color = msg.color || "#fff";

  if (msg.is_admin) {
    const tag = document.createElement("span");
    tag.className = "adminTag";
    tag.textContent = "ADMIN";
    name.appendChild(tag);
  } else {
    name.textContent = msg.display_name || "Someone";
  }

  const bubble = document.createElement("div");
  bubble.className = "chatBubble";

  if (msg.type === "image") {
    const img = document.createElement("img");
    img.src = msg.content;
    img.alt = "photo";
    bubble.appendChild(img);
  } else {
    const t = document.createElement("div");
    t.textContent = msg.content;
    bubble.appendChild(t);
  }

  const meta = document.createElement("div");
  meta.className = "chatMeta";
  meta.textContent = formatTime(msg.created_at);

  if (currentRole === "admin") {
    const more = [];
    if (msg.from_username) more.push("from: " + msg.from_username);
    if (msg.from_user_id) more.push("#" + msg.from_user_id);
    if (more.length) meta.textContent = meta.textContent + " • " + more.join(" • ");

    const del = document.createElement("button");
    del.className = "ghost";
    del.style.marginLeft = "8px";
    del.textContent = "Delete";
    del.addEventListener("click", async () => {
      if (!confirm("Delete this message?")) return;
      const {
        status,
        data
      } = await post("/admin/chat/delete", {
        message_id: msg.id
      });
      if (status === 200 && data.ok) {
        if (chatMessages) chatMessages.innerHTML = "";
        chatAfterId = 0;
        tickChat();
      }
    });
    meta.appendChild(del);
  }

  bubble.appendChild(meta);

  wrap.appendChild(name);
  wrap.appendChild(bubble);
  chatMessages.appendChild(wrap);

  chatMessages.scrollTop = chatMessages.scrollHeight;
}

async function tickChat() {
  if (!chatPanel || !chatPanel.classList.contains("show")) return;

  const {
    status,
    data
  } = await get(`/chat/messages?after_id=${chatAfterId}&limit=80`);
  if (status === 200 && data.ok) {
    chatEnabled = !!data.enabled;
    if (currentRole === "admin" && chatToggleBtn) {
      chatToggleBtn.textContent = chatEnabled ? "Stop chat" : "Start chat";
    }

    const msgs = data.messages || [];
    for (const msg of msgs) {
      chatAfterId = Math.max(chatAfterId, Number(msg.id || 0));
      appendMessage(msg);
    }
    return;
  }
}

async function sendChatText() {
  const text = String(chatInput?.value || "").trim();
  if (!text) return;
  chatSendBtn.disabled = true;
  const {
    status,
    data
  } = await post("/chat/send", {
    type: "text",
    text
  });
  chatSendBtn.disabled = false;
  if (status === 200 && data.ok) {
    chatInput.value = "";
    tickChat();
  } else {
    alert("Chat failed: " + (data.error || status));
    loadChatState();
  }
}

async function sendChatImage(file) {
  const toDataUrl = (f) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = reject;
    r.readAsDataURL(f);
  });

  try {
    const dataUrl = await toDataUrl(file);
    const {
      status,
      data
    } = await post("/chat/send", {
      type: "image",
      image_data_url: dataUrl
    });
    if (status === 200 && data.ok) {
      tickChat();
    } else {
      alert("Image failed: " + (data.error || status));
      loadChatState();
    }
  } catch (e) {
    alert("Image read failed.");
  } finally {
    if (chatImageInput) chatImageInput.value = "";
  }
}

chatBtn?.addEventListener("click", openChat);
adminChatBtn?.addEventListener("click", openChat);
chatCloseBtn?.addEventListener("click", closeChat);
chatPanel?.addEventListener("click", (e) => {
  if (e.target === chatPanel) closeChat();
});

chatSendBtn?.addEventListener("click", sendChatText);
chatInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChatText();
});

chatImageBtn?.addEventListener("click", () => chatImageInput?.click());
chatImageInput?.addEventListener("change", () => {
  const f = chatImageInput?.files?.[0];
  if (f) sendChatImage(f);
});

// Admin controls
chatToggleBtn?.addEventListener("click", async () => {
  if (currentRole !== "admin") return;
  const next = !chatEnabled;
  const {
    status,
    data
  } = await post("/admin/chat/toggle", {
    enabled: next
  });
  if (status === 200 && data.ok) {
    chatEnabled = !!data.enabled;
    chatToggleBtn.textContent = chatEnabled ? "Stop chat" : "Start chat";
    loadChatState();
  } else {
    alert("Toggle failed: " + (data.error || status));
  }
});

chatClearBtn?.addEventListener("click", async () => {
  if (currentRole !== "admin") return;
  if (!confirm("Clear ALL chat messages?")) return;
  const {
    status,
    data
  } = await post("/admin/chat/clear", {});
  if (status === 200 && data.ok) {
    if (chatMessages) chatMessages.innerHTML = "";
    chatAfterId = 0;
    tickChat();
  } else {
    alert("Clear failed: " + (data.error || status));
  }
});

// =========================
// SAVER
// =========================
const saverBtn = document.getElementById("saverBtn");
const saverPanel = document.getElementById("saverPanel");
const saverCloseBtn = document.getElementById("saverCloseBtn");
const saverTextarea = document.getElementById("saverTextarea");
const saverSaveBtn = document.getElementById("saverSaveBtn");
const saverDownloadBtn = document.getElementById("saverDownloadBtn");
const saverEmptyBtn = document.getElementById("saverEmptyBtn");
const saverStat = document.getElementById("saverStat");
const saverMsg = document.getElementById("saverMsg");

async function refreshSaverStats() {
  const {
    status,
    data
  } = await get("/saver/stats");
  if (status === 200 && data.ok) {
    const n = Number(data.total_lines || 0);
    if (saverStat) saverStat.textContent = "Saved lines: " + n;
    if (saverEmptyBtn) saverEmptyBtn.classList.toggle("hidden", n === 0);
    return n;
  }
  return 0;
}

function openSaver() {
  if (currentRole !== "customer") return;
  saverPanel?.classList.add("show");
  saverPanel?.setAttribute("aria-hidden", "false");
  setMsg(saverMsg, "", "muted");
  refreshSaverStats();
}

function closeSaver() {
  saverPanel?.classList.remove("show");
  saverPanel?.setAttribute("aria-hidden", "true");
}

saverBtn?.addEventListener("click", openSaver);
saverCloseBtn?.addEventListener("click", closeSaver);
saverPanel?.addEventListener("click", (e) => {
  if (e.target === saverPanel) closeSaver();
});

saverSaveBtn?.addEventListener("click", async () => {
  const lines_text = String(saverTextarea?.value || "");
  if (!lines_text.trim()) return setMsg(saverMsg, "Paste lines first.", "bad");

  setMsg(saverMsg, "Saving…", "muted");
  const {
    status,
    data
  } = await post("/saver/save", {
    lines_text
  });
  if (status === 200 && data.ok) {
    saverTextarea.value = "";
    const n = await refreshSaverStats();
    setMsg(saverMsg, "Saved ✅ Total lines: " + n, "ok");
  } else {
    setMsg(saverMsg, "Failed: " + (data.error || status), "bad");
  }
});

saverDownloadBtn?.addEventListener("click", async () => {
  if (currentRole !== "customer") return;
  window.open(API + "/saver/download", "_blank");
  if (saverEmptyBtn) saverEmptyBtn.classList.remove("hidden");
});

saverEmptyBtn?.addEventListener("click", async () => {
  if (!confirm("Remove all saved lines from your account?")) return;
  setMsg(saverMsg, "Removing…", "muted");
  const {
    status,
    data
  } = await post("/saver/clear", {});
  if (status === 200 && data.ok) {
    await refreshSaverStats();
    setMsg(saverMsg, "Empty ✅", "ok");
  } else {
    setMsg(saverMsg, "Failed: " + (data.error || status), "bad");
  }
});

// =========================
// 8) INIT
// =========================
(async function init() {
  const {
    status,
    data
  } = await get("/me");
  if (status === 200 && data.ok) {
    currentRole = data.role || "customer";
    if (currentRole === "admin") {
      showAdmin(data.username);
      startPolling();
    } else {
      showSmsLive(data.username);
      await refreshBalance();
      await refreshActiveNumber();
      await refreshServicesOverview();
      await refreshOtpList();
    }
  } else {
    showLogin("");
  }
})();
const API = "/api/v1";
const PREFS_KEY = "myonez_web_prefs_v1";

const AVATAR_TINTS = [
  { bg: "#DCFCE7", fg: "#166534" },
  { bg: "#FFEDD5", fg: "#9A3412" },
  { bg: "#EDE9FE", fg: "#5B21B6" },
  { bg: "#FEF3C7", fg: "#92400E" },
  { bg: "#FCE7F3", fg: "#9D174D" },
  { bg: "#CFFAFE", fg: "#155E75" },
  { bg: "#F1F5F9", fg: "#475569" },
];

const CHANNELS = [
  { id: "whatsapp", label: "WhatsApp", desc: "Opens your WhatsApp", cls: "wa-ico", icon: "💬" },
  { id: "telegram", label: "Telegram", desc: "Opens Telegram with your message ready", cls: "tg-ico", icon: "✈" },
  { id: "phone", label: "SMS", desc: "Opens your phone's SMS app", cls: "sms-ico", icon: "✉" },
  { id: "email", label: "Gmail", desc: "Opens your mail app with the message ready", cls: "gm-ico", icon: "M" },
  { id: "messenger", label: "Messenger", desc: "Copies the message, then opens the chat", cls: "ms-ico", icon: "⚡" },
];

const CHANNEL_LABEL = Object.fromEntries(CHANNELS.map((c) => [c.id, c.label]));

const state = {
  user: null,
  contacts: [],
  touchpoints: [],
  analytics: null,
  drafts: [],
  notifications: [],
  emailAccount: null,
  activeView: "overview",
  contactRel: "all",
  draftTab: "review",
  authMode: "login",
  otpChallenge: null,
  otpPayloadCache: null,
  forgotChallenge: null,
  editingContactId: null,
  detailContactId: null,
  activeDraft: null,
  activeSendMessageId: null,
  activeSendUrl: "",
  reschedulePointId: null,
  rhythmContactId: null,
  interactionContactId: null,
  interactionTouchpointId: null,
  prefs: loadPrefs(),
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let sessionExpired = false;
let refreshPromise = null;
let dueTimer = null;

function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      defaultChannel: raw.defaultChannel || "whatsapp",
      defaultTone: raw.defaultTone || "warm",
      defaultLength: raw.defaultLength || "medium",
      defaultRhythm: Number(raw.defaultRhythm) || 30,
    };
  } catch {
    return { defaultChannel: "whatsapp", defaultTone: "warm", defaultLength: "medium", defaultRhythm: 30 };
  }
}

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
  } catch {
    // ignore storage errors
  }
}

function cookie(name) {
  const prefix = `${name}=`;
  const row = document.cookie.split("; ").find((item) => item.startsWith(prefix));
  return row ? decodeURIComponent(row.slice(prefix.length)) : "";
}

function errorMessage(data) {
  const detail = data?.error?.detail ?? data?.detail ?? data;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item?.message || String(item)).join(" ");
  if (detail && typeof detail === "object") {
    if (typeof detail.detail === "string") return detail.detail;
    return Object.values(detail)
      .flat()
      .map((item) => item?.message || item)
      .filter((item) => typeof item === "string")
      .join(" ");
  }
  return "";
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function initials(name = "?") {
  return String(name).trim().split(/\s+/).slice(0, 2).map((p) => p[0] || "").join("").toUpperCase() || "?";
}

function tintFor(name = "") {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length];
}

function avatarHTML(name, photo, extraClass = "") {
  if (photo) return `<span class="avatar ${extraClass}"><img src="${escapeHTML(photo)}" alt=""></span>`;
  const t = tintFor(name);
  return `<span class="avatar ${extraClass}" style="background:${t.bg};color:${t.fg}">${escapeHTML(initials(name))}</span>`;
}

function paintAvatar(el, name, photo) {
  if (!el) return;
  if (photo) {
    el.style.background = "";
    el.style.color = "";
    el.innerHTML = `<img src="${escapeHTML(photo)}" alt="">`;
  } else {
    const t = tintFor(name);
    el.style.background = t.bg;
    el.style.color = t.fg;
    el.textContent = initials(name);
  }
}

function daysSince(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86400000));
}

function computeHealth(days, intervalDays) {
  if (days === null) return 0;
  const interval = intervalDays && intervalDays > 0 ? intervalDays : 30;
  return Math.max(0, Math.min(100, Math.round(100 * (1 - days / (interval * 2)))));
}

function healthColor(score) {
  if (score >= 70) return "#15803D";
  if (score >= 40) return "#D97706";
  return "#DC2626";
}

function healthRingHTML(score, size = 44, stroke = 4, darkBg = false) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.max(0, Math.min(100, score)) / 100);
  const color = darkBg ? (score >= 70 ? "#4ADE80" : score >= 40 ? "#60A5FA" : "#F87171") : healthColor(score);
  const track = darkBg ? "rgba(255,255,255,0.18)" : "#E2E8F0";
  const label = darkBg
    ? `<strong style="font-size:15px;color:#fff">${score}%</strong><small style="color:#C7D2E3">health</small>`
    : `<strong style="font-size:12px;color:#0F172A">${score}</strong>`;
  return `
    <div class="health-ring" style="width:${size}px;height:${size}px">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${stroke}"/>
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
          stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"/>
      </svg>
      <div class="health-ring-label">${label}</div>
    </div>`;
}

function duePill(dueIso) {
  if (!dueIso) return { text: "Scheduled", cls: "upcoming" };
  const diffDays = Math.floor((new Date(dueIso).getTime() - Date.now()) / 86400000);
  if (diffDays < 0) {
    const late = Math.abs(diffDays);
    return { text: `${late} ${late === 1 ? "day" : "days"} late`, cls: "overdue" };
  }
  if (diffDays === 0) return { text: "Due today", cls: "today" };
  if (diffDays === 1) return { text: "Tomorrow", cls: "upcoming" };
  return { text: `In ${diffDays} days`, cls: "upcoming" };
}

function lastContactText(iso) {
  const d = daysSince(iso);
  if (d === null) return "Never contacted";
  if (d === 0) return "Today";
  if (d === 1) return "Yesterday";
  return `${d} days ago`;
}

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2800);
}

/* ======================== API CLIENT ======================== */
function endSession() {
  sessionExpired = true;
  if (dueTimer) {
    clearInterval(dueTimer);
    dueTimer = null;
  }
  closeModal();
  showAuth();
}

function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = fetch(`${API}/auth/refresh/`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-CSRFToken": cookie("csrftoken") },
    }).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function api(path, options = {}, retry = true) {
  if (sessionExpired && retry) throw new Error("Your session expired. Sign in again.");
  const headers = { ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (!["GET", "HEAD"].includes(options.method || "GET")) headers["X-CSRFToken"] = cookie("csrftoken");
  const res = await fetch(`${API}${path}`, { credentials: "same-origin", ...options, headers });
  if (res.status === 401 && retry) {
    const refreshed = await refreshSession();
    if (refreshed.ok) return api(path, options, false);
    endSession();
    throw new Error("Your session expired. Sign in again.");
  }
  const data = res.status === 204 ? null : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(data) || `Request failed (${res.status})`);
  return data;
}

async function listAll(path) {
  const items = [];
  let next = path;
  while (next) {
    const page = await api(next);
    items.push(...(page.results || []));
    if (!page.next) break;
    const u = new URL(page.next, location.origin);
    next = `${u.pathname.replace(/^\/api\/v1/, "")}${u.search}`;
  }
  return items;
}

/* ======================== AUTH FLOW ======================== */
function showAuthView(which) {
  $("#auth-main-view").classList.toggle("hidden", which !== "main");
  $("#auth-otp-view").classList.toggle("hidden", which !== "otp");
  $("#auth-forgot-view").classList.toggle("hidden", which !== "forgot");
  $("#auth-error").textContent = "";
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isSignup = mode === "signup";
  $("#auth-title").textContent = isSignup ? "Create your account" : "Log in";
  $("#auth-subtitle").textContent = isSignup
    ? "It takes less than a minute."
    : "Welcome back. Your contacts and memories stay private.";
  $("#signup-names").classList.toggle("hidden", !isSignup);
  $("#confirm-password-field").classList.toggle("hidden", !isSignup);
  $("#terms-row").classList.toggle("hidden", !isSignup);
  $("#forgot-row").classList.toggle("hidden", isSignup);
  $("#auth-submit-label").textContent = isSignup ? "Create account" : "Log in";
  $("#auth-switch-prefix").textContent = isSignup ? "Already have an account?" : "New here?";
  $("#auth-switch").textContent = isSignup ? "Log in" : "Sign up";
  $("#auth-password").placeholder = isSignup ? "At least 10 characters" : "Your password";
  $("#auth-error").textContent = "";
}

function showAuth() {
  $("#auth-screen").classList.remove("hidden");
  $("#app-shell").classList.add("hidden");
  showAuthView("main");
  setAuthMode("login");
}

function showApp() {
  sessionExpired = false;
  $("#auth-screen").classList.add("hidden");
  $("#app-shell").classList.remove("hidden");
  paintUserChrome();
  switchView(state.activeView || "overview");
  startDuePolling();
}

function paintUserChrome() {
  if (!state.user) return;
  $("#user-name").textContent = state.user.name;
  $("#user-email").textContent = state.user.email;
  $("#settings-name-display").textContent = state.user.name;
  $("#settings-email-display").textContent = state.user.email;
  $("#profile-name").value = state.user.name || "";
  $("#profile-timezone").value = state.user.timezone || "UTC";
  paintAvatar($("#user-avatar"), state.user.name, state.user.photo);
  paintAvatar($("#settings-avatar"), state.user.name, state.user.photo);
  updateHeaderTitle();
}

function updateHeaderTitle() {
  const now = new Date();
  $("#today-label").textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const h = now.getHours();
  const greet = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  const first = (state.user?.name || "").split(/\s+/)[0];
  const titles = {
    overview: first ? `${greet}, ${first}` : greet,
    contacts: "Contacts",
    drafts: "Drafts",
    touchpoints: "Schedule",
    email: "Settings",
  };
  $("#page-title").textContent = titles[state.activeView] || "MyOneZ";
}

function switchView(view) {
  state.activeView = view;
  $$(".view").forEach((s) => s.classList.add("hidden"));
  const target = $(`#${view}-view`);
  if (target) target.classList.remove("hidden");
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  updateHeaderTitle();
  if (view === "email") renderSettings();
}

/* ======================== DATA LOADING ======================== */
async function loadData() {
  const [contacts, touchpoints, drafts, analytics, notifications] = await Promise.all([
    listAll("/contacts/"),
    listAll("/touchpoints/"),
    listAll("/messages/"),
    api("/analytics/overview/"),
    api("/notifications/").catch(() => ({ results: [] })),
  ]);
  state.contacts = contacts;
  state.touchpoints = touchpoints;
  state.drafts = drafts;
  state.analytics = analytics;
  state.notifications = notifications.results || [];
  renderAll();
}

async function loadEmailAccount() {
  try {
    state.emailAccount = await api("/users/me/email/");
  } catch {
    state.emailAccount = null;
  }
  renderSettings();
}

function startDuePolling() {
  if (dueTimer) clearInterval(dueTimer);
  const poll = async () => {
    try {
      const res = await api("/messages/dispatch-due/", { method: "POST" });
      state.notifications = res.results || [];
      renderNotificationsChrome();
    } catch {
      // ignore transient errors
    }
  };
  poll();
  dueTimer = setInterval(poll, 20000);
}

/* ======================== RENDERERS ======================== */
function renderAll() {
  renderHome();
  renderContacts();
  renderDrafts();
  renderSchedule();
  renderSettings();
  renderNotificationsChrome();
}

function renderNotificationsChrome() {
  const unread = state.notifications.filter((n) => !n.opened_at);
  const badge = $("#notif-badge");
  badge.textContent = String(unread.length);
  badge.classList.toggle("hidden", unread.length === 0);

  const dueWrap = $("#due-sends");
  if (!unread.length) {
    dueWrap.innerHTML = "";
    return;
  }
  const top = unread[0];
  dueWrap.innerHTML = `
    <div class="due-banner">
      <div>
        <strong>${escapeHTML(top.title)}</strong>
        <small>${escapeHTML(top.body)}</small>
      </div>
      <button class="button secondary small-btn" type="button" data-open-notif="${escapeHTML(top.id)}">Open</button>
    </div>`;
}

function contactHealth(contact) {
  const interval = contact.schedule?.interval_min_days || state.prefs.defaultRhythm;
  return computeHealth(daysSince(contact.last_contacted_at), interval);
}

function renderHome() {
  const waiting = state.drafts.filter((m) => m.status === "draft" || m.status === "queued");
  const activePoints = state.touchpoints.filter((t) => ["upcoming", "overdue", "snoozed"].includes(t.status));
  const now = Date.now();
  const endToday = new Date();
  endToday.setHours(23, 59, 59, 999);
  const endWeek = now + 7 * 86400000;

  let dueToday = 0;
  let overdue = 0;
  let laterWeek = 0;
  for (const tp of activePoints) {
    const ms = new Date(tp.due_at).getTime();
    if (ms < now) overdue += 1;
    else if (ms <= endToday.getTime()) dueToday += 1;
    else if (ms <= endWeek) laterWeek += 1;
  }

  // Hero card
  $("#hero-drafts").textContent =
    waiting.length === 0
      ? "No drafts waiting"
      : `${waiting.length} ${waiting.length === 1 ? "draft is" : "drafts are"} waiting`;

  const firstOverdue = activePoints.find((t) => new Date(t.due_at).getTime() < now);
  $("#hero-copy").textContent =
    overdue > 0 && firstOverdue
      ? `${overdue} overdue — start with ${firstOverdue.contact_name || "your contact"}.`
      : dueToday > 0
      ? `${dueToday} check-in due today.`
      : "Everyone is up to date.";

  const activeContacts = state.contacts.filter((c) => c.status === "active");
  const avgHealth = activeContacts.length
    ? Math.round(activeContacts.reduce((acc, c) => acc + contactHealth(c), 0) / activeContacts.length)
    : 100;
  $("#hero-health-ring").innerHTML = healthRingHTML(avgHealth, 66, 5, true);

  // Drafts tab badge
  const navBadge = $("#drafts-nav-badge");
  navBadge.textContent = String(waiting.length);
  navBadge.classList.toggle("hidden", waiting.length === 0);

  // 3 Stat Cards
  $("#stats-grid").innerHTML = `
    <div class="stat"><strong>${dueToday}</strong><span>Due today</span></div>
    <div class="stat"><strong class="${overdue > 0 ? "danger" : ""}">${overdue}</strong><span>Overdue</span></div>
    <div class="stat"><strong>${laterWeek}</strong><span>Later this week</span></div>
  `;

  // Up next list
  const contactMap = new Map(state.contacts.map((c) => [c.id, c]));
  const sorted = [...activePoints].sort((a, b) => new Date(a.due_at) - new Date(b.due_at)).slice(0, 6);
  const upEl = $("#upcoming-list");
  if (!sorted.length) {
    upEl.innerHTML = `<div class="person-card"><div class="empty" style="width:100%">No upcoming check-ins yet. Add a contact and set a schedule.</div></div>`;
    return;
  }
  upEl.innerHTML = sorted
    .map((tp) => {
      const c = contactMap.get(tp.contact_id) || { id: tp.contact_id, name: tp.contact_name || "Contact", relationship: "friend" };
      const pill = duePill(tp.due_at);
      const score = contactHealth(c);
      return `
        <div class="person-card">
          <button class="person-card-main" type="button" data-open-contact="${escapeHTML(c.id)}">
            ${avatarHTML(c.name, c.photo)}
            <div class="person-meta">
              <div class="person-name-row">
                <strong>${escapeHTML(c.name)}</strong>
                <span class="status-pill ${pill.cls}">${escapeHTML(pill.text)}</span>
              </div>
              <p class="person-sub">${escapeHTML(c.relationship || "Contact")} · ${escapeHTML(lastContactText(c.last_contacted_at))}</p>
            </div>
          </button>
          ${healthRingHTML(score, 42, 4, false)}
        </div>`;
    })
    .join("");
}

function renderContacts() {
  const q = ($("#contact-search").value || "").trim().toLowerCase();
  const filtered = state.contacts.filter((c) => {
    if (state.contactRel !== "all" && c.relationship !== state.contactRel) return false;
    if (!q) return true;
    return [c.name, c.email, c.phone, c.whatsapp, c.telegram, c.messenger]
      .filter(Boolean)
      .some((v) => v.toLowerCase().includes(q));
  });
  const el = $("#contacts-grid");
  if (!filtered.length) {
    el.innerHTML = `<div class="person-card"><div class="empty" style="width:100%">No contacts match your filter.</div></div>`;
    return;
  }
  el.innerHTML = filtered
    .map((c) => {
      const score = contactHealth(c);
      return `
        <div class="person-card">
          <button class="person-card-main" type="button" data-open-contact="${escapeHTML(c.id)}">
            ${avatarHTML(c.name, c.photo)}
            <div class="person-meta">
              <div class="person-name-row"><strong>${escapeHTML(c.name)}</strong></div>
              <p class="person-sub">${escapeHTML(c.relationship || "contact")} · ${escapeHTML(lastContactText(c.last_contacted_at))}</p>
            </div>
          </button>
          <div style="display:flex;align-items:center;gap:10px">
            ${healthRingHTML(score, 40, 4, false)}
            <button class="button secondary small-btn" type="button" data-quick-draft="${escapeHTML(c.id)}">Draft</button>
          </div>
        </div>`;
    })
    .join("");
}

function renderDrafts() {
  const q = ($("#draft-search").value || "").trim().toLowerCase();
  const contactMap = new Map(state.contacts.map((c) => [c.id, c]));
  const tabMap = {
    review: ["draft", "queued"],
    scheduled: ["approved"],
    sent: ["sent", "delivered"],
    failed: ["failed", "cancelled"],
  };
  const allowed = tabMap[state.draftTab] || ["draft"];
  const list = state.drafts.filter((m) => {
    if (!allowed.includes(m.status)) return false;
    if (!q) return true;
    const c = contactMap.get(m.contact);
    return (m.body || "").toLowerCase().includes(q) || (c?.name || "").toLowerCase().includes(q);
  });
  const el = $("#drafts-list");
  if (!list.length) {
    el.innerHTML = `<div class="draft-card"><div class="empty">No messages in this tab.</div></div>`;
    return;
  }
  el.innerHTML = list
    .map((m) => {
      const c = contactMap.get(m.contact) || { name: "Contact" };
      const ch = CHANNEL_LABEL[m.channel || c.preferred_channel] || "Message";
      const canReview = ["draft", "approved", "queued", "failed"].includes(m.status);
      return `
        <article class="draft-card">
          <div class="draft-card-top">
            <div style="display:flex;align-items:center;gap:10px">
              ${avatarHTML(c.name, c.photo)}
              <div>
                <strong>${escapeHTML(c.name)}</strong>
                <div class="chip-meta" style="margin-top:3px">
                  <span class="mini-tag">${escapeHTML(m.purpose.replace("_", " "))}</span>
                  <span class="mini-tag">${escapeHTML(m.tone)}</span>
                  <span class="mini-tag">${escapeHTML(ch)}</span>
                  ${m.scheduled_for && m.status === "approved" ? `<span class="mini-tag">Due ${escapeHTML(new Date(m.scheduled_for).toLocaleString())}</span>` : ""}
                </div>
              </div>
            </div>
            <span class="status-pill ${m.status === "sent" ? "healthy" : m.status === "failed" ? "overdue" : "upcoming"}">${escapeHTML(m.status)}</span>
          </div>
          <p class="draft-card-body">${escapeHTML(m.body)}</p>
          <div class="draft-card-foot">
            <small class="muted">${new Date(m.created_at).toLocaleString()}</small>
            <div style="display:flex;gap:8px">
              ${canReview ? `<button class="button primary small-btn" type="button" data-review-draft="${escapeHTML(m.id)}">Review</button>` : ""}
              ${["approved", "queued"].includes(m.status) ? `<button class="button secondary small-btn" type="button" data-open-send="${escapeHTML(m.id)}">Send</button>` : ""}
              <button class="button danger small-btn" type="button" data-del-draft="${escapeHTML(m.id)}">Delete</button>
            </div>
          </div>
        </article>`;
    })
    .join("");
}

function renderSchedule() {
  const active = state.touchpoints
    .filter((t) => ["upcoming", "overdue", "snoozed"].includes(t.status))
    .sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
  const el = $("#touchpoints-list");
  if (!active.length) {
    el.innerHTML = `<div class="schedule-card"><div class="empty">No scheduled check-ins yet. Open any contact to set a rhythm.</div></div>`;
    return;
  }
  const now = Date.now();
  const endToday = new Date();
  endToday.setHours(23, 59, 59, 999);
  const endWeek = now + 7 * 86400000;

  const groups = { Overdue: [], Today: [], "This week": [], Later: [] };
  for (const tp of active) {
    const ms = new Date(tp.due_at).getTime();
    if (ms < now) groups.Overdue.push(tp);
    else if (ms <= endToday.getTime()) groups.Today.push(tp);
    else if (ms <= endWeek) groups["This week"].push(tp);
    else groups.Later.push(tp);
  }
  const contactMap = new Map(state.contacts.map((c) => [c.id, c]));

  el.innerHTML = Object.entries(groups)
    .filter(([, arr]) => arr.length > 0)
    .map(
      ([label, arr]) => `
      <h4 class="schedule-group-title">${label} (${arr.length})</h4>
      ${arr
        .map((tp) => {
          const c = contactMap.get(tp.contact_id) || { id: tp.contact_id, name: tp.contact_name || "Contact" };
          const pill = duePill(tp.due_at);
          return `
            <div class="schedule-card">
              <div class="draft-card-top">
                <div style="display:flex;align-items:center;gap:12px">
                  ${avatarHTML(c.name, c.photo)}
                  <div>
                    <strong>${escapeHTML(c.name)}</strong>
                    <div style="margin-top:3px"><span class="status-pill ${pill.cls}">${escapeHTML(pill.text)}</span> <small class="muted">${new Date(tp.due_at).toLocaleString()}</small></div>
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button class="button primary small-btn" type="button" data-quick-draft="${escapeHTML(c.id)}">Draft</button>
                  <button class="button secondary small-btn" type="button" data-log-tp="${escapeHTML(tp.id)}" data-tp-contact="${escapeHTML(c.id)}">Log talk</button>
                  <button class="button secondary small-btn" type="button" data-move-tp="${escapeHTML(tp.id)}" data-tp-due="${escapeHTML(tp.due_at)}">Move</button>
                  <button class="button secondary small-btn" type="button" data-snooze-tp="${escapeHTML(tp.id)}">Snooze 1d</button>
                  <button class="text-button" type="button" data-skip-tp="${escapeHTML(tp.id)}">Skip</button>
                </div>
              </div>
            </div>`;
        })
        .join("")}`
    )
    .join("");
}

function renderSettings() {
  // Channel list matching mobile Settings.tsx
  $("#channel-settings-list").innerHTML = CHANNELS.map(
    (ch) => `
    <button class="settings-row-btn" type="button" data-set-default-channel="${ch.id}">
      <span class="channel-icon ${ch.cls}">${ch.icon}</span>
      <span class="settings-row-copy">
        <strong>${ch.label}</strong>
        <small>${ch.desc}</small>
      </span>
      ${state.prefs.defaultChannel === ch.id ? `<span class="default-badge">Default</span>` : ""}
      <span class="chev">›</span>
    </button>`
  ).join("");

  // Email summary
  if (state.emailAccount?.from_email) {
    $("#email-summary-text").textContent = `${state.emailAccount.from_email} (${state.emailAccount.host || "SMTP"})`;
    $("#mail-from").value = state.emailAccount.from_email || "";
    $("#mail-host").value = state.emailAccount.host || "smtp.gmail.com";
    $("#mail-port").value = state.emailAccount.port || 587;
    $("#mail-username").value = state.emailAccount.username || "";
    $("#mail-security").value = state.emailAccount.security || "tls";
  }

  // Defaults chips
  $$("[data-def-tone]").forEach((b) => b.classList.toggle("active", b.dataset.defTone === state.prefs.defaultTone));
  $$("[data-def-length]").forEach((b) => b.classList.toggle("active", b.dataset.defLength === state.prefs.defaultLength));
  $$("[data-def-rhythm]").forEach((b) => b.classList.toggle("active", Number(b.dataset.defRhythm) === state.prefs.defaultRhythm));
}

/* ======================== MODALS ======================== */
function openModal(id) {
  $("#modal-backdrop").classList.remove("hidden");
  $$(".modal").forEach((m) => m.classList.add("hidden"));
  $(`#${id}`).classList.remove("hidden");
}

function closeModal() {
  $("#modal-backdrop").classList.add("hidden");
  $$(".modal").forEach((m) => m.classList.add("hidden"));
}

/* ======================== CONTACT DETAIL ======================== */
async function openContactDetail(contactId) {
  state.detailContactId = contactId;
  const c = state.contacts.find((x) => x.id === contactId);
  if (!c) return;
  openModal("detail-modal");
  $("#contact-detail").innerHTML = `<div class="empty">Loading details...</div>`;

  const [memories, interactions, schedules] = await Promise.all([
    listAll(`/contacts/${contactId}/memories/`),
    listAll(`/contacts/${contactId}/interactions/`),
    listAll(`/contacts/${contactId}/schedules/`),
  ]);
  const sched = schedules[0] || null;
  const score = computeHealth(daysSince(c.last_contacted_at), sched?.interval_min_days || state.prefs.defaultRhythm);

  $("#contact-detail").innerHTML = `
    <div class="detail-header">
      ${avatarHTML(c.name, c.photo, "large")}
      <div style="flex:1">
        <h2 style="margin:0 0 4px">${escapeHTML(c.name)}</h2>
        <div class="chip-meta">
          <span class="mini-tag">${escapeHTML(c.relationship)}</span>
          ${c.preferred_channel ? `<span class="mini-tag">${escapeHTML(CHANNEL_LABEL[c.preferred_channel] || c.preferred_channel)}</span>` : ""}
          <span class="mini-tag">Last: ${escapeHTML(lastContactText(c.last_contacted_at))}</span>
        </div>
      </div>
      ${healthRingHTML(score, 54, 5, false)}
    </div>

    <div class="detail-actions">
      <button class="button primary small-btn" type="button" data-quick-draft="${escapeHTML(c.id)}">AI Draft</button>
      <button class="button secondary small-btn" type="button" data-quick-own="${escapeHTML(c.id)}">Write my own</button>
      <button class="button secondary small-btn" type="button" data-open-log="${escapeHTML(c.id)}">Log a talk</button>
      <button class="button secondary small-btn" type="button" data-open-rhythm="${escapeHTML(c.id)}">${sched ? `Every ${sched.interval_min_days}d` : "Set rhythm"}</button>
      <button class="button secondary small-btn" type="button" data-edit-contact="${escapeHTML(c.id)}">Edit</button>
      <button class="button danger small-btn" type="button" data-delete-contact="${escapeHTML(c.id)}">Delete</button>
    </div>

    <div class="detail-section">
      <h3>Memories (${memories.length})</h3>
      ${
        memories.length
          ? memories
              .map(
                (m) => `
          <div class="memory-row">
            <div>
              <p>${escapeHTML(m.content)}</p>
              <small>${escapeHTML(m.category.replace("_", " "))} · ${m.allow_drafting ? "Used in AI drafts" : "Private note"}</small>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0">
              <button class="button secondary small-btn" type="button" data-toggle-mem="${escapeHTML(m.id)}" data-mem-allow="${m.allow_drafting ? "0" : "1"}">${m.allow_drafting ? "Opt out" : "Use in drafts"}</button>
              <button class="text-button danger" type="button" data-del-mem="${escapeHTML(m.id)}">Delete</button>
            </div>
          </div>`
              )
              .join("")
          : `<p class="muted">No memories saved yet. Add details you want to remember.</p>`
      }
      <form id="add-memory-form" class="memory-add-form">
        <div class="memory-add-row">
          <select name="category">
            <option value="interest">Interest</option>
            <option value="life_event">Life event</option>
            <option value="shared_experience">Shared experience</option>
            <option value="discussion">Discussion</option>
            <option value="plan">Plan</option>
            <option value="preference">Preference</option>
            <option value="other">Other</option>
          </select>
          <input name="content" type="text" placeholder="Add a memory (e.g. Loves espresso, started new job)" required>
          <button class="button primary small-btn" type="submit">Add</button>
        </div>
        <label class="check-row" style="margin:0"><input name="allow_drafting" type="checkbox" checked><span>Allow AI to use this memory in drafts</span></label>
      </form>
    </div>

    <div class="detail-section">
      <h3>Recent talks (${interactions.length})</h3>
      ${
        interactions.length
          ? interactions
              .slice(0, 8)
              .map(
                (it) => `
          <div class="interaction-row">
            <div>
              <p><strong>${escapeHTML(it.kind.replace("_", " "))}</strong>${it.channel ? ` via ${escapeHTML(it.channel)}` : ""}${it.notes ? ` — ${escapeHTML(it.notes)}` : ""}</p>
              <small>${new Date(it.occurred_at).toLocaleString()}</small>
            </div>
            <button class="text-button danger" type="button" data-del-int="${escapeHTML(it.id)}">Delete</button>
          </div>`
              )
              .join("")
          : `<p class="muted">No talks logged yet.</p>`
      }
    </div>
  `;

  $("#add-memory-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/contacts/${contactId}/memories/`, {
        method: "POST",
        body: JSON.stringify({
          category: fd.get("category"),
          content: fd.get("content"),
          allow_drafting: fd.get("allow_drafting") === "on",
        }),
      });
      toast("Memory saved");
      openContactDetail(contactId);
    } catch (err) {
      toast(err.message);
    }
  });
}

/* ======================== CONTACT ADD / EDIT ======================== */
function openContactModal(contact = null) {
  state.editingContactId = contact ? contact.id : null;
  const f = $("#contact-form");
  f.reset();
  $("#contact-title").textContent = contact ? `Edit ${contact.name}` : "Add contact";
  $("#contact-kicker").textContent = contact ? "Update profile" : "Grow your circle";
  $("#contact-submit").textContent = contact ? "Save changes" : "Save contact";
  if (contact) {
    f.name.value = contact.name || "";
    f.relationship.value = contact.relationship || "friend";
    f.preferred_channel.value = contact.preferred_channel || "";
    f.email.value = contact.email || "";
    f.phone.value = contact.phone || "";
    f.whatsapp.value = contact.whatsapp || "";
    f.telegram.value = contact.telegram || "";
    f.messenger.value = contact.messenger || "";
    f.birthday.value = contact.birthday || "";
    f.timezone.value = contact.timezone || "";
    paintAvatar($("#contact-photo-preview"), contact.name, contact.photo);
  } else {
    f.preferred_channel.value = state.prefs.defaultChannel;
    paintAvatar($("#contact-photo-preview"), "+", null);
  }
  openModal("contact-modal");
}

/* ======================== PERSON PICKER HELPER ======================== */
function setupPersonPicker(searchId, hiddenId, listId, onSelect) {
  const searchEl = $(searchId);
  const hiddenEl = $(hiddenId);
  const listEl = $(listId);

  const render = (q = "") => {
    const query = q.trim().toLowerCase();
    const matches = state.contacts.filter((c) => !query || c.name.toLowerCase().includes(query) || (c.email || "").toLowerCase().includes(query));
    listEl.innerHTML = matches.length
      ? matches
          .slice(0, 12)
          .map(
            (c) => `
          <button type="button" class="person-option ${hiddenEl.value === c.id ? "selected" : ""}" data-pick-id="${escapeHTML(c.id)}">
            <strong>${escapeHTML(c.name)}</strong>
            <span>${escapeHTML(c.relationship)} ${c.email ? `· ${escapeHTML(c.email)}` : ""}</span>
          </button>`
          )
          .join("")
      : `<p class="empty" style="padding:10px">No matching contacts</p>`;
  };

  searchEl.addEventListener("focus", () => {
    render(searchEl.value);
    listEl.classList.remove("hidden");
  });
  searchEl.addEventListener("input", () => {
    render(searchEl.value);
    listEl.classList.remove("hidden");
  });
  listEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pick-id]");
    if (!btn) return;
    const c = state.contacts.find((x) => x.id === btn.dataset.pickId);
    if (!c) return;
    hiddenEl.value = c.id;
    searchEl.value = c.name;
    listEl.classList.add("hidden");
    if (onSelect) onSelect(c);
  });
}

/* ======================== DRAFT & REVIEW DRAFT ======================== */
function openNewDraftModal(contactId = null) {
  state.activeDraft = null;
  $("#draft-title").textContent = "New AI draft";
  $("#draft-subtitle").textContent = "Pick a person and a topic to generate a message.";
  $("#draft-compose-step").classList.remove("hidden");
  $("#draft-review-step").classList.add("hidden");
  $("#draft-other").value = "";
  $("#draft-memories").innerHTML = "";
  if (contactId) {
    const c = state.contacts.find((x) => x.id === contactId);
    if (c) {
      $("#draft-contact").value = c.id;
      $("#draft-contact-search").value = c.name;
      loadDraftMemories(c.id);
    }
  } else {
    $("#draft-contact").value = "";
    $("#draft-contact-search").value = "";
  }
  openModal("draft-modal");
}

async function loadDraftMemories(contactId) {
  const mems = await listAll(`/contacts/${contactId}/memories/`);
  const opted = mems.filter((m) => m.allow_drafting);
  $("#draft-memories").innerHTML = opted.length
    ? `<div class="chip-meta" style="margin-bottom:10px">${opted.map((m) => `<span class="mini-tag">★ ${escapeHTML(m.content.slice(0, 48))}</span>`).join("")}</div>`
    : "";
}

async function generateNewDraft(purpose, customInstruction = "") {
  const contactId = $("#draft-contact").value;
  if (!contactId) return toast("Select a contact first");
  try {
    toast("Generating draft...");
    const msg = await api("/messages/generate/", {
      method: "POST",
      body: JSON.stringify({
        contact: contactId,
        purpose,
        tone: state.prefs.defaultTone,
        length: state.prefs.defaultLength,
        custom_instruction: customInstruction,
        include_history: true,
      }),
    });
    await loadData();
    openReviewDraftModal(msg.id);
  } catch (err) {
    toast(err.message);
  }
}

function openReviewDraftModal(draftId) {
  const msg = state.drafts.find((m) => m.id === draftId);
  if (!msg) return;
  state.activeDraft = msg;
  const c = state.contacts.find((x) => x.id === msg.contact);
  $("#draft-title").textContent = c ? `Review draft for ${c.name}` : "Review draft";
  $("#draft-subtitle").textContent = "Edit text, change tone/length and Regenerate, or send now.";
  $("#draft-compose-step").classList.add("hidden");
  $("#draft-review-step").classList.remove("hidden");

  $$("#review-tone-chips .choice-chip").forEach((b) => b.classList.toggle("active", b.dataset.tone === msg.tone));
  $$("#review-length-chips .choice-chip").forEach((b) => b.classList.toggle("active", b.dataset.length === msg.length));
  $("#review-instruction").value = msg.custom_instruction || "";
  $("#draft-body").value = msg.body || "";
  $("#message-channel").value = msg.channel || c?.preferred_channel || state.prefs.defaultChannel;
  $("#draft-schedule").classList.toggle("hidden", !msg.scheduled_for);
  if (msg.scheduled_for) {
    $("#draft-schedule").textContent = `Scheduled for ${new Date(msg.scheduled_for).toLocaleString()}`;
  }
  openModal("draft-modal");
}

function openWriteOwnModal(contactId = null) {
  $("#write-own-form").reset();
  $("#own-channel").value = state.prefs.defaultChannel;
  if (contactId) {
    const c = state.contacts.find((x) => x.id === contactId);
    if (c) {
      $("#own-contact").value = c.id;
      $("#own-contact-search").value = c.name;
      if (c.preferred_channel) $("#own-channel").value = c.preferred_channel;
    }
  }
  openModal("write-own-modal");
}

async function openSendSheet(messageId, overrideChannel = null) {
  const msg = state.drafts.find((m) => m.id === messageId);
  if (!msg) return;
  try {
    let current = msg;
    const channel = overrideChannel || msg.channel || state.prefs.defaultChannel;
    if (current.status === "draft" || current.status === "failed") {
      current = await api(`/messages/${messageId}/`, {
        method: "PATCH",
        body: JSON.stringify({
          body: current.body,
          status: "approved",
          channel,
          send_in: 1,
          send_unit: "minutes",
        }),
      });
    }
    const sheet = await api(`/messages/${messageId}/send-sheet/`);
    state.activeSendMessageId = messageId;
    state.activeSendUrl = sheet.deep_link || "";
    const chLabel = CHANNEL_LABEL[sheet.channel] || "app";
    $("#send-kicker").textContent = `Send via ${chLabel}`;
    $("#send-title").textContent = "Did you send it?";
    $("#send-hint").textContent = `Opening ${chLabel} does not send the message automatically. MyOneZ logs it as sent only when you confirm below.`;
    $("#send-recipient").textContent = sheet.recipient || "";
    $("#send-subject-block").classList.toggle("hidden", !sheet.subject);
    $("#send-subject").textContent = sheet.subject || "";
    $("#send-body").textContent = sheet.body || "";
    $("#send-link").href = sheet.deep_link || "#";
    $("#send-link").textContent = `Open ${chLabel}`;
    openModal("send-modal");
    if (sheet.deep_link) window.open(sheet.deep_link, "_blank", "noopener");
  } catch (err) {
    toast(err.message);
  }
}

/* ======================== EVENT WIRING ======================== */
function wireEvents() {
  // Password eye toggles
  document.addEventListener("click", (e) => {
    const eye = e.target.closest("[data-toggle-pass]");
    if (eye) {
      const inp = $(`#${eye.dataset.togglePass}`);
      if (inp) inp.type = inp.type === "password" ? "text" : "password";
    }
  });

  // Auth mode switching
  $("#auth-switch").addEventListener("click", () => setAuthMode(state.authMode === "login" ? "signup" : "login"));
  $("#open-forgot-btn").addEventListener("click", () => {
    $("#forgot-request-form").classList.remove("hidden");
    $("#forgot-confirm-form").classList.add("hidden");
    $("#forgot-dev-banner").classList.add("hidden");
    showAuthView("forgot");
  });
  $("#forgot-back").addEventListener("click", () => showAuthView("main"));
  $("#otp-back").addEventListener("click", () => showAuthView("main"));

  // Login / Signup submit
  $("#auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#auth-error").textContent = "";
    const fd = new FormData(e.target);
    const email = (fd.get("email") || "").trim();
    const password = fd.get("password") || "";
    try {
      let payload;
      let endpoint;
      if (state.authMode === "signup") {
        const first = (fd.get("first_name") || "").trim();
        const last = (fd.get("last_name") || "").trim();
        const confirm = fd.get("password_confirm") || "";
        if (!first) throw new Error("Enter your first name.");
        if (password !== confirm) throw new Error("Passwords do not match.");
        if (!$("#auth-terms").checked) throw new Error("Please agree to the Terms and Privacy Policy.");
        endpoint = "/auth/register/";
        payload = {
          name: `${first} ${last}`.trim(),
          email,
          password,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        };
      } else {
        endpoint = "/auth/login/";
        payload = { email, password };
      }
      state.otpPayloadCache = { endpoint, payload };
      const res = await api(endpoint, { method: "POST", body: JSON.stringify(payload) }, false);
      if (res.otp_required) {
        state.otpChallenge = res.challenge_id;
        $("#otp-desc").textContent = res.detail || `We sent a 6-digit code to ${email}. It expires in 10 minutes.`;
        const banner = $("#otp-dev-banner");
        if (res.debug_code) {
          banner.textContent = `Dev code: ${res.debug_code}`;
          banner.classList.remove("hidden");
        } else {
          banner.classList.add("hidden");
        }
        $("#auth-otp").value = "";
        showAuthView("otp");
      } else {
        state.user = res;
        showApp();
        await Promise.all([loadData(), loadEmailAccount()]);
      }
    } catch (err) {
      $("#auth-error").textContent = err.message;
    }
  });

  // OTP Verify & Resend
  $("#otp-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#auth-error").textContent = "";
    try {
      const user = await api(
        "/auth/verify-otp/",
        { method: "POST", body: JSON.stringify({ challenge_id: state.otpChallenge, code: $("#auth-otp").value.trim() }) },
        false
      );
      state.user = user;
      showApp();
      await Promise.all([loadData(), loadEmailAccount()]);
    } catch (err) {
      $("#auth-error").textContent = err.message;
    }
  });

  $("#otp-resend").addEventListener("click", async () => {
    if (!state.otpPayloadCache) return;
    try {
      const res = await api(state.otpPayloadCache.endpoint, { method: "POST", body: JSON.stringify(state.otpPayloadCache.payload) }, false);
      state.otpChallenge = res.challenge_id;
      if (res.debug_code) {
        $("#otp-dev-banner").textContent = `Dev code: ${res.debug_code}`;
        $("#otp-dev-banner").classList.remove("hidden");
      }
      toast("New verification code sent");
    } catch (err) {
      $("#auth-error").textContent = err.message;
    }
  });

  // Forgot password request & confirm
  $("#forgot-request-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#auth-error").textContent = "";
    try {
      const res = await api(
        "/auth/password-reset/",
        { method: "POST", body: JSON.stringify({ email: $("#forgot-email").value.trim() }) },
        false
      );
      state.forgotChallenge = res.challenge_id;
      $("#forgot-desc").textContent = res.detail || "Enter the 6-digit code and your new password.";
      if (res.debug_code) {
        $("#forgot-dev-banner").textContent = `Dev code: ${res.debug_code}`;
        $("#forgot-dev-banner").classList.remove("hidden");
      }
      $("#forgot-request-form").classList.add("hidden");
      $("#forgot-confirm-form").classList.remove("hidden");
    } catch (err) {
      $("#auth-error").textContent = err.message;
    }
  });

  $("#forgot-confirm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#auth-error").textContent = "";
    try {
      await api(
        "/auth/password-reset/confirm/",
        {
          method: "POST",
          body: JSON.stringify({
            challenge_id: state.forgotChallenge,
            code: $("#forgot-code").value.trim(),
            new_password: $("#forgot-new-password").value,
          }),
        },
        false
      );
      toast("Password updated. Please log in.");
      showAuthView("main");
      setAuthMode("login");
    } catch (err) {
      $("#auth-error").textContent = err.message;
    }
  });

  // Navigation & Global Clicks
  $$(".nav-item").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));
  $$("[data-go]").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.go)));
  $$("[data-close]").forEach((b) => b.addEventListener("click", closeModal));
  $("#modal-backdrop").addEventListener("click", (e) => {
    if (e.target.id === "modal-backdrop") closeModal();
  });

  // Notifications Bell
  $("#notif-bell-btn").addEventListener("click", () => {
    const el = $("#notifications-list");
    el.innerHTML = state.notifications.length
      ? state.notifications
          .map(
            (n) => `
          <div class="notif-item">
            <div>
              <strong>${escapeHTML(n.title)}</strong>
              <p class="muted" style="margin:3px 0 0;font-size:13px">${escapeHTML(n.body)}</p>
            </div>
            <button class="button primary small-btn" type="button" data-open-notif="${escapeHTML(n.id)}">Open</button>
          </div>`
          )
          .join("")
      : `<div class="empty">You are all caught up! No notifications right now.</div>`;
    openModal("notifications-modal");
  });

  // Search & Filter tabs
  $("#contact-search").addEventListener("input", renderContacts);
  $("#draft-search").addEventListener("input", renderDrafts);
  $$("#contact-filters .pill-tab").forEach((b) =>
    b.addEventListener("click", () => {
      state.contactRel = b.dataset.rel;
      $$("#contact-filters .pill-tab").forEach((x) => x.classList.toggle("active", x === b));
      renderContacts();
    })
  );
  $$("[data-draft-tab]").forEach((b) =>
    b.addEventListener("click", () => {
      state.draftTab = b.dataset.draftTab;
      $$("[data-draft-tab]").forEach((x) => x.classList.toggle("active", x === b));
      renderDrafts();
    })
  );

  // Open modals
  $("#add-contact-button").addEventListener("click", () => openContactModal(null));
  $("#draft-button").addEventListener("click", () => openNewDraftModal(null));
  $("#write-own-button").addEventListener("click", () => openWriteOwnModal(null));
  $("[data-open-draft]").addEventListener("click", () => openNewDraftModal(null));

  // Person pickers
  setupPersonPicker("#draft-contact-search", "#draft-contact", "#draft-contact-list", (c) => loadDraftMemories(c.id));
  setupPersonPicker("#own-contact-search", "#own-contact", "#own-contact-list", (c) => {
    if (c.preferred_channel) $("#own-channel").value = c.preferred_channel;
  });

  // Draft topics
  $$("[data-draft-reason]").forEach((b) => b.addEventListener("click", () => generateNewDraft(b.dataset.draftReason)));
  $("#draft-other-go").addEventListener("click", () => {
    const custom = $("#draft-other").value.trim();
    if (!custom) return toast("Type a short direction first");
    generateNewDraft("custom", custom);
  });

  // Review draft chips & actions
  $$("#review-tone-chips .choice-chip").forEach((b) =>
    b.addEventListener("click", () => {
      $$("#review-tone-chips .choice-chip").forEach((x) => x.classList.toggle("active", x === b));
    })
  );
  $$("#review-length-chips .choice-chip").forEach((b) =>
    b.addEventListener("click", () => {
      $$("#review-length-chips .choice-chip").forEach((x) => x.classList.toggle("active", x === b));
    })
  );

  $("#regenerate-draft").addEventListener("click", async () => {
    if (!state.activeDraft) return;
    const tone = $("#review-tone-chips .choice-chip.active")?.dataset.tone || state.activeDraft.tone;
    const length = $("#review-length-chips .choice-chip.active")?.dataset.length || state.activeDraft.length;
    const custom_instruction = $("#review-instruction").value.trim();
    try {
      toast("Regenerating...");
      await api(`/messages/${state.activeDraft.id}/`, {
        method: "PATCH",
        body: JSON.stringify({ tone, length, custom_instruction }),
      });
      const updated = await api(`/messages/${state.activeDraft.id}/regenerate/`, { method: "POST", body: JSON.stringify({ include_history: true }) });
      state.activeDraft = updated;
      $("#draft-body").value = updated.body;
      await loadData();
      toast("Draft regenerated");
    } catch (err) {
      toast(err.message);
    }
  });

  $("#save-draft").addEventListener("click", async () => {
    if (!state.activeDraft) return;
    try {
      await api(`/messages/${state.activeDraft.id}/`, {
        method: "PATCH",
        body: JSON.stringify({
          body: $("#draft-body").value,
          channel: $("#message-channel").value,
          custom_instruction: $("#review-instruction").value.trim(),
        }),
      });
      await loadData();
      toast("Draft saved");
    } catch (err) {
      toast(err.message);
    }
  });

  $("#approve-draft").addEventListener("click", async () => {
    if (!state.activeDraft) return;
    try {
      const updated = await api(`/messages/${state.activeDraft.id}/`, {
        method: "PATCH",
        body: JSON.stringify({
          body: $("#draft-body").value,
          channel: $("#message-channel").value,
          status: "approved",
          send_in: Number($("#send-in").value) || 1,
          send_unit: $("#send-unit").value,
        }),
      });
      state.activeDraft = updated;
      await loadData();
      toast("Message scheduled");
      closeModal();
    } catch (err) {
      toast(err.message);
    }
  });

  $("#send-now-draft").addEventListener("click", async () => {
    if (!state.activeDraft) return;
    try {
      await api(`/messages/${state.activeDraft.id}/`, {
        method: "PATCH",
        body: JSON.stringify({ body: $("#draft-body").value, channel: $("#message-channel").value }),
      });
      await loadData();
      await openSendSheet(state.activeDraft.id, $("#message-channel").value);
    } catch (err) {
      toast(err.message);
    }
  });

  $("#delete-open-draft").addEventListener("click", async () => {
    if (!state.activeDraft) return;
    try {
      await api(`/messages/${state.activeDraft.id}/`, { method: "DELETE" });
      await loadData();
      closeModal();
      toast("Draft deleted");
    } catch (err) {
      toast(err.message);
    }
  });

  // Write My Own submit & save draft
  const createOwn = async (sendNow) => {
    const contact = $("#own-contact").value;
    const body = $("#own-body").value.trim();
    const channel = $("#own-channel").value;
    if (!contact) return toast("Select a contact first");
    if (!body) return toast("Write a message first");
    try {
      const msg = await api("/messages/", {
        method: "POST",
        body: JSON.stringify({
          contact,
          purpose: "custom",
          tone: state.prefs.defaultTone,
          length: state.prefs.defaultLength,
          custom_instruction: "manual",
          body,
          channel,
        }),
      });
      await loadData();
      if (sendNow) await openSendSheet(msg.id, channel);
      else {
        closeModal();
        toast("Saved as draft");
      }
    } catch (err) {
      toast(err.message);
    }
  };
  $("#write-own-form").addEventListener("submit", (e) => {
    e.preventDefault();
    createOwn(true);
  });
  $("#own-save-draft").addEventListener("click", () => createOwn(false));

  // Send sheet copy & "Yes, mark as sent"
  $("#copy-recipient").addEventListener("click", () => {
    navigator.clipboard?.writeText($("#send-recipient").textContent);
    toast("Recipient copied");
  });
  $("#copy-subject").addEventListener("click", () => {
    navigator.clipboard?.writeText($("#send-subject").textContent);
    toast("Subject copied");
  });
  $("#copy-message").addEventListener("click", () => {
    navigator.clipboard?.writeText($("#send-body").textContent);
    toast("Message copied");
  });
  $("#confirm-mark-sent").addEventListener("click", async () => {
    if (!state.activeSendMessageId) return;
    try {
      await api(`/messages/${state.activeSendMessageId}/mark-sent/`, { method: "POST" });
      await loadData();
      closeModal();
      toast("Marked as sent!");
    } catch (err) {
      toast(err.message);
    }
  });

  // Contact form submit
  $("#contact-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (!fd.get("photo")?.size) fd.delete("photo");
    if (!fd.get("birthday")) fd.delete("birthday");
    try {
      const url = state.editingContactId ? `/contacts/${state.editingContactId}/` : "/contacts/";
      const method = state.editingContactId ? "PATCH" : "POST";
      const saved = await api(url, { method, body: fd });
      if (!state.editingContactId) {
        // Create default schedule for new contact
        await api(`/contacts/${saved.id}/schedules/`, {
          method: "POST",
          body: JSON.stringify({
            mode: "fixed",
            interval_min_days: state.prefs.defaultRhythm,
            interval_max_days: state.prefs.defaultRhythm,
          }),
        }).catch(() => {});
      }
      await loadData();
      closeModal();
      toast(state.editingContactId ? "Contact updated" : "Contact added");
    } catch (err) {
      toast(err.message);
    }
  });

  // Interaction form submit
  $("#interaction-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const body = {
        kind: fd.get("kind"),
        channel: fd.get("channel") || "",
        notes: fd.get("notes") || "",
        use_for_drafting: fd.get("use_for_drafting") === "on",
        occurred_at: new Date().toISOString(),
      };
      if (state.interactionTouchpointId) body.touchpoint = state.interactionTouchpointId;
      await api(`/contacts/${state.interactionContactId}/interactions/`, { method: "POST", body: JSON.stringify(body) });
      await loadData();
      closeModal();
      toast("Talk logged and schedule updated");
    } catch (err) {
      toast(err.message);
    }
  });

  // Schedule Move form submit
  $("#schedule-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const iso = new Date($("#schedule-due").value).toISOString();
      await api(`/touchpoints/${state.reschedulePointId}/reschedule/`, { method: "PATCH", body: JSON.stringify({ due_at: iso }) });
      await loadData();
      closeModal();
      toast("Check-in moved");
    } catch (err) {
      toast(err.message);
    }
  });

  // Rhythm form submit
  $("#rhythm-mode").addEventListener("change", () => {
    $("#rhythm-max-wrap").classList.toggle("hidden", $("#rhythm-mode").value === "fixed");
  });
  $("#rhythm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = $("#rhythm-mode").value;
    const minDays = Number($("#rhythm-min").value);
    const maxDays = mode === "fixed" ? minDays : Math.max(minDays, Number($("#rhythm-max").value));
    try {
      const existing = await listAll(`/contacts/${state.rhythmContactId}/schedules/`);
      if (existing[0]) {
        await api(`/contacts/${state.rhythmContactId}/schedules/${existing[0].id}/`, {
          method: "PATCH",
          body: JSON.stringify({ mode, interval_min_days: minDays, interval_max_days: maxDays, status: "active" }),
        });
      } else {
        await api(`/contacts/${state.rhythmContactId}/schedules/`, {
          method: "POST",
          body: JSON.stringify({ mode, interval_min_days: minDays, interval_max_days: maxDays }),
        });
      }
      await loadData();
      closeModal();
      toast("Rhythm saved");
    } catch (err) {
      toast(err.message);
    }
  });

  // Settings: Profile edit, photo upload, Email drawer, Defaults, Logout
  $("#toggle-profile-edit").addEventListener("click", () => $("#profile-form").classList.toggle("hidden"));
  $("#profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      state.user = await api("/users/me/", {
        method: "PATCH",
        body: JSON.stringify({ name: $("#profile-name").value.trim(), timezone: $("#profile-timezone").value.trim() || "UTC" }),
      });
      paintUserChrome();
      $("#profile-form").classList.add("hidden");
      toast("Profile updated");
    } catch (err) {
      toast(err.message);
    }
  });

  $("#user-photo").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("photo", file);
    try {
      state.user = await api("/users/me/", { method: "PATCH", body: fd });
      paintUserChrome();
      toast("Photo updated");
    } catch (err) {
      toast(err.message);
    }
  });

  $("#toggle-email-settings").addEventListener("click", () => $("#email-form").classList.toggle("hidden"));
  $("#email-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      from_email: fd.get("from_email"),
      host: fd.get("host"),
      port: Number(fd.get("port")),
      username: fd.get("username"),
      security: fd.get("security"),
    };
    if (fd.get("password")) payload.password = fd.get("password");
    try {
      state.emailAccount = await api("/users/me/email/", { method: "PUT", body: JSON.stringify(payload) });
      renderSettings();
      toast("Email settings saved");
    } catch (err) {
      toast(err.message);
    }
  });
  $("#email-test").addEventListener("click", async () => {
    try {
      await api("/users/me/email/", { method: "POST" });
      toast("Test email sent!");
    } catch (err) {
      toast(err.message);
    }
  });

  $("#logout-button").addEventListener("click", async () => {
    await api("/auth/logout/", { method: "POST" }).catch(() => {});
    endSession();
  });

  // Delegated dynamic clicks
  document.addEventListener("click", async (e) => {
    const t = e.target;

    const openContact = t.closest("[data-open-contact]");
    if (openContact) return openContactDetail(openContact.dataset.openContact);

    const quickDraft = t.closest("[data-quick-draft]");
    if (quickDraft) return openNewDraftModal(quickDraft.dataset.quickDraft);

    const quickOwn = t.closest("[data-quick-own]");
    if (quickOwn) return openWriteOwnModal(quickOwn.dataset.quickOwn);

    const reviewDraft = t.closest("[data-review-draft]");
    if (reviewDraft) return openReviewDraftModal(reviewDraft.dataset.reviewDraft);

    const openSend = t.closest("[data-open-send]");
    if (openSend) return openSendSheet(openSend.dataset.openSend);

    const delDraft = t.closest("[data-del-draft]");
    if (delDraft) {
      await api(`/messages/${delDraft.dataset.delDraft}/`, { method: "DELETE" });
      await loadData();
      return toast("Message deleted");
    }

    const editContact = t.closest("[data-edit-contact]");
    if (editContact) {
      const c = state.contacts.find((x) => x.id === editContact.dataset.editContact);
      if (c) openContactModal(c);
      return;
    }

    const delContact = t.closest("[data-delete-contact]");
    if (delContact) {
      if (!confirm("Delete this contact and all their memories?")) return;
      await api(`/contacts/${delContact.dataset.deleteContact}/`, { method: "DELETE" });
      await loadData();
      closeModal();
      return toast("Contact deleted");
    }

    const openLog = t.closest("[data-open-log]");
    if (openLog) {
      state.interactionContactId = openLog.dataset.openLog;
      state.interactionTouchpointId = null;
      $("#interaction-form").reset();
      return openModal("interaction-modal");
    }

    const logTp = t.closest("[data-log-tp]");
    if (logTp) {
      state.interactionContactId = logTp.dataset.tpContact;
      state.interactionTouchpointId = logTp.dataset.logTp;
      $("#interaction-form").reset();
      return openModal("interaction-modal");
    }

    const openRhythm = t.closest("[data-open-rhythm]");
    if (openRhythm) {
      state.rhythmContactId = openRhythm.dataset.openRhythm;
      const scheds = await listAll(`/contacts/${state.rhythmContactId}/schedules/`);
      const s = scheds[0];
      $("#rhythm-mode").value = s?.mode || "fixed";
      $("#rhythm-min").value = s?.interval_min_days || state.prefs.defaultRhythm;
      $("#rhythm-max").value = s?.interval_max_days || state.prefs.defaultRhythm;
      $("#rhythm-max-wrap").classList.toggle("hidden", $("#rhythm-mode").value === "fixed");
      return openModal("rhythm-modal");
    }

    const moveTp = t.closest("[data-move-tp]");
    if (moveTp) {
      state.reschedulePointId = moveTp.dataset.moveTp;
      const d = new Date(moveTp.dataset.tpDue || Date.now() + 86400000);
      d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      $("#schedule-due").value = d.toISOString().slice(0, 16);
      return openModal("schedule-modal");
    }

    const snoozeTp = t.closest("[data-snooze-tp]");
    if (snoozeTp) {
      const tomorrow = new Date(Date.now() + 86400000).toISOString();
      await api(`/touchpoints/${snoozeTp.dataset.snoozeTp}/transition/`, {
        method: "PATCH",
        body: JSON.stringify({ status: "snoozed", due_at: tomorrow }),
      });
      await loadData();
      return toast("Snoozed 1 day");
    }

    const skipTp = t.closest("[data-skip-tp]");
    if (skipTp) {
      await api(`/touchpoints/${skipTp.dataset.skipTp}/transition/`, {
        method: "PATCH",
        body: JSON.stringify({ status: "skipped" }),
      });
      await loadData();
      return toast("Check-in skipped");
    }

    const toggleMem = t.closest("[data-toggle-mem]");
    if (toggleMem && state.detailContactId) {
      await api(`/contacts/${state.detailContactId}/memories/${toggleMem.dataset.toggleMem}/`, {
        method: "PATCH",
        body: JSON.stringify({ allow_drafting: toggleMem.dataset.memAllow === "1" }),
      });
      return openContactDetail(state.detailContactId);
    }

    const delMem = t.closest("[data-del-mem]");
    if (delMem && state.detailContactId) {
      await api(`/contacts/${state.detailContactId}/memories/${delMem.dataset.delMem}/`, { method: "DELETE" });
      return openContactDetail(state.detailContactId);
    }

    const delInt = t.closest("[data-del-int]");
    if (delInt && state.detailContactId) {
      await api(`/contacts/${state.detailContactId}/interactions/${delInt.dataset.delInt}/`, { method: "DELETE" });
      await loadData();
      return openContactDetail(state.detailContactId);
    }

    const setDefCh = t.closest("[data-set-default-channel]");
    if (setDefCh) {
      state.prefs.defaultChannel = setDefCh.dataset.setDefaultChannel;
      savePrefs();
      renderSettings();
      return toast(`Default channel set to ${CHANNEL_LABEL[state.prefs.defaultChannel]}`);
    }

    const defTone = t.closest("[data-def-tone]");
    if (defTone) {
      state.prefs.defaultTone = defTone.dataset.defTone;
      savePrefs();
      renderSettings();
      return;
    }

    const defLen = t.closest("[data-def-length]");
    if (defLen) {
      state.prefs.defaultLength = defLen.dataset.defLength;
      savePrefs();
      renderSettings();
      return;
    }

    const defRhy = t.closest("[data-def-rhythm]");
    if (defRhy) {
      state.prefs.defaultRhythm = Number(defRhy.dataset.defRhythm);
      savePrefs();
      renderSettings();
      return;
    }

    const openNotif = t.closest("[data-open-notif]");
    if (openNotif) {
      const n = state.notifications.find((x) => x.id === openNotif.dataset.openNotif);
      if (!n) return;
      await api(`/notifications/${n.id}/open/`, { method: "POST" }).catch(() => {});
      closeModal();
      await loadData();
      if (n.message_id) return openReviewDraftModal(n.message_id);
      if (n.contact_id) return openContactDetail(n.contact_id);
    }
  });
}

/* ======================== BOOT ======================== */
async function boot() {
  wireEvents();
  try {
    state.user = await api("/users/me/");
    showApp();
    await Promise.all([loadData(), loadEmailAccount()]);
  } catch {
    showAuth();
  }
}

document.addEventListener("DOMContentLoaded", boot);

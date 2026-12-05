import { $, api, applyBranding, countTo, esc, fmt, listen, snow } from "./common.js";
import { setUpSound, sfx } from "./sound.js";

const MAX_BARS = 5; // plus an "Everything else" row, so it always fits a 16:9 screen
const MILESTONES = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
const FUN_SECONDS = 8;
const SPOTLIGHT_SECONDS = 6;
const TOAST_SECONDS = 6.5;

// The third tile cycles through these, counting up each time. `per` is how many fit in one hour.
const FUN = [
  { icon: "🍪", label: "batches of cookies baked instead", note: "30 minutes each", per: 2 },
  { icon: "⛄", label: "snowmen built", note: "1 hour each", per: 1 },
  { icon: "🎁", label: "presents wrapped", note: "5 minutes each", per: 12 },
  { icon: "☕", label: "mugs of cocoa, sipped slowly", note: "15 minutes each", per: 4 },
  { icon: "🎶", label: "carols sung", note: "3 minutes each", per: 20 },
  { icon: "🎬", label: "holiday movies watched", note: "2 hours each", per: 0.5 },
  { icon: "🛷", label: "Santa-sized Christmas Eves", note: "24 hours each", per: 1 / 24 },
];

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const CONFETTI_COLORS = ["#f4c95d", "#e8384f", "#2e9e68", "#f7f9fc", "#7cc4ff"];

let latest = [];
let stats = null; // what's on screen now
let funIndex = 0;
let spotIndex = 0;
let toastTimer;
const barState = new Map(); // row name -> { width, hours } last drawn, so bars grow from where they were

init();

async function init() {
  snow($("#snow"), { count: 110 });
  setUpSound({ page: "counter" });
  await applyBranding();
  await refresh();
  listen(
    {
      wish: ({ item, stats: next }) => {
        latest = [item, ...latest].slice(0, 8);
        celebrateWish(item, next);
      },
      refresh: () => refresh(),
    },
    () => refresh(),
  );
  setInterval(refresh, 60_000);
  setInterval(rotateFun, FUN_SECONDS * 1000);
  setInterval(rotateSpotlight, SPOTLIGHT_SECONDS * 1000);
}

async function refresh() {
  try {
    const data = await api("/api/wall?take=8");
    latest = data.items;
    render(data.stats);
    renderSpotlight();
  } catch { /* server restarting */ }
}

function render(next, { flash = null } = {}) {
  stats = next;
  const h = next.totalHours;
  setOdometer(h);
  countTo($("#wishCount"), next.wishCount, { duration: 800 });
  $("#eqPeople").textContent = (h / 2080).toFixed(1);
  countTo($("#eqWeeks"), Math.round(h / 40));
  countTo($("#eqFunNum"), Math.round(h * FUN[funIndex].per));
  if (!$("#eqFunLabel").innerHTML) drawFunLabel();
  renderGoal(h);
  renderBars(next.categories, flash);
}

// ---- A new wish: toast, then the odometer rolls with a burst -------------

function celebrateWish(item, next) {
  showToast(item);
  spotIndex = 0;
  renderSpotlight();
  const before = stats?.totalHours ?? 0;
  setTimeout(() => {
    render(next, { flash: item.category });
    const gained = next.totalHours - before;
    if (gained <= 0) return;
    sfx("odometer");
    burst(gained);
    $$equivs().forEach((el, i) => setTimeout(() => restart(el, "pop"), 250 + i * 160));
    const passed = MILESTONES.filter((m) => before < m && next.totalHours >= m).pop();
    if (passed) setTimeout(() => milestone(passed), 1900);
  }, 900);
}

function showToast(item) {
  const el = $("#toast");
  el.innerHTML = `
    <span class="toast-eyebrow">✨ A new wish just came in</span>
    <span class="toast-wish">“…${esc(item.wallText)}”</span>
    ${item.hours > 0 ? `<span class="toast-hours">+${fmt(item.hours)} hours a year</span>` : ""}`;
  restart(el, "show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), TOAST_SECONDS * 1000);
}

/** Gold sparkles fly out of the odometer and a "+N hours" tag floats up from it. */
function burst(gained) {
  const wrap = $("#odoWrap");
  restart(wrap, "bump");
  if (reduceMotion) return;
  const tag = document.createElement("span");
  tag.className = "odo-plus";
  tag.textContent = `+${fmt(gained)} hours`;
  wrap.append(tag);
  tag.addEventListener("animationend", () => tag.remove());
  for (let i = 0; i < 18; i++) {
    const s = document.createElement("span");
    s.className = "spark";
    s.textContent = i % 3 ? "✦" : "❄";
    const angle = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
    const dist = 14 + Math.random() * 12; // rem
    s.style.setProperty("--dx", `${Math.cos(angle) * dist * 1.6}rem`);
    s.style.setProperty("--dy", `${Math.sin(angle) * dist * 0.55}rem`);
    s.style.setProperty("--delay", `${Math.random() * 0.25}s`);
    wrap.append(s);
    s.addEventListener("animationend", () => s.remove());
  }
}

// ---- Milestones ------------------------------------------------------------

function renderGoal(h) {
  const next = MILESTONES.find((m) => m > h);
  const el = $("#goal");
  el.classList.toggle("hidden", !next);
  if (!next) return;
  const prev = MILESTONES.filter((m) => m <= h).pop() ?? 0;
  $("#goalTarget").textContent = fmt(next);
  $("#goalToGo").textContent = fmt(next - h);
  $("#goalFill").style.width = `${Math.max(2, ((h - prev) / (next - prev)) * 100)}%`;
}

function milestone(m) {
  const el = $("#milestone");
  el.innerHTML = `<div class="milestone-card"><div class="milestone-eyebrow">🎉 Milestone! 🎉</div><div class="milestone-num">${fmt(m)}</div><div class="milestone-label">hours a year, given back</div></div>`;
  restart(el, "show");
  sfx("fanfare");
  confetti();
  setTimeout(() => el.classList.remove("show"), 5500);
}

function confetti() {
  if (reduceMotion) return;
  const host = $("#confetti");
  for (let i = 0; i < 150; i++) {
    const p = document.createElement("span");
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
    p.style.setProperty("--delay", `${Math.random() * 1.2}s`);
    p.style.setProperty("--dur", `${3 + Math.random() * 2.5}s`);
    p.style.setProperty("--drift", `${(Math.random() - 0.5) * 30}vw`);
    p.style.setProperty("--spin", `${(Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 1080)}deg`);
    host.append(p);
    p.addEventListener("animationend", () => p.remove());
  }
}

// ---- Equivalents -------------------------------------------------------------

const $$equivs = () => [...document.querySelectorAll(".equiv")];

function drawFunLabel() {
  const f = FUN[funIndex];
  $("#eqFunIcon").textContent = f.icon;
  $("#eqFunLabel").innerHTML = `${esc(f.label)}<br><small>(${esc(f.note)})</small>`;
}

/** Turns the fun tile over to the next equivalent, which counts up from zero. */
function rotateFun() {
  if (!stats) return;
  const el = $("#eqFun");
  el.classList.add("turning");
  setTimeout(() => {
    funIndex = (funIndex + 1) % FUN.length;
    drawFunLabel();
    const num = $("#eqFunNum");
    num.dataset.value = 0;
    num.textContent = "0";
    el.classList.remove("turning");
    countTo(num, Math.round(stats.totalHours * FUN[funIndex].per), { duration: 1400 });
  }, reduceMotion ? 0 : 420);
}

// ---- Rolling odometer ----------------------------------------------------

function setOdometer(value) {
  const el = $("#odometer");
  const text = fmt(value);
  el.setAttribute("aria-label", `${text} hours`);
  const chars = [...text];
  // Rebuild only when the number of characters changes; otherwise roll the existing wheels.
  if (el.children.length !== chars.length) {
    el.innerHTML = chars.map((c) => /\d/.test(c)
      ? `<span class="digit"><span class="wheel">${"0123456789".split("").map((d) => `<span>${d}</span>`).join("")}</span></span>`
      : `<span class="comma">${c}</span>`).join("");
  }
  chars.forEach((c, i) => {
    const wheel = el.children[i].querySelector(".wheel");
    if (wheel) wheel.style.transform = `translateY(${-Number(c) * 10}%)`;
  });
}

// ---- Category bars (single series: one color, ranked, values labeled) -----

function renderBars(categories, flash) {
  const rows = categories.slice(0, MAX_BARS);
  if (categories.length > MAX_BARS) {
    const rest = categories.slice(MAX_BARS);
    rows.push({ name: "Everything else", hours: rest.reduce((s, c) => s + c.hours, 0), count: rest.reduce((s, c) => s + c.count, 0) });
    if (flash && rest.some((c) => c.name === flash)) flash = "Everything else";
  }
  const host = $("#bars");
  if (rows.length === 0) {
    host.innerHTML = `<div class="bars-empty">Waiting for the first wish…</div>`;
    return;
  }
  const max = Math.max(1, ...rows.map((r) => r.hours));
  // Draw at the old sizes first, then move to the new ones so the bars and numbers grow.
  host.innerHTML = rows.map((r) => {
    const was = barState.get(r.name) ?? { width: 0, hours: 0 };
    return `
      <div class="bar-row${r.name === flash ? " flash" : ""}" title="${esc(r.name)}: ${fmt(r.hours)} hours from ${r.count} wish${r.count === 1 ? "" : "es"}">
        <span class="bar-name">${esc(r.name)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${was.width}%"></span></span>
        <span class="bar-value" data-value="${was.hours}">${fmt(was.hours)}</span>
      </div>`;
  }).join("");
  void host.offsetWidth;
  rows.forEach((r, i) => {
    const row = host.children[i];
    const width = Math.max(1.5, (r.hours / max) * 100);
    row.querySelector(".bar-fill").style.width = `${width}%`;
    countTo(row.querySelector(".bar-value"), r.hours, { duration: 1200 });
    barState.set(r.name, { width, hours: r.hours });
  });
}

// ---- Latest wishes, one at a time in the footer ----------------------------

function renderSpotlight() {
  const el = $("#ticker");
  if (!latest.length) {
    el.innerHTML = "Make your wish at the tablet ✨";
    return;
  }
  const item = latest[spotIndex % latest.length];
  el.innerHTML = `<b>Latest wishes:</b> <span class="spot">“…${esc(item.wallText)}”${item.hours > 0 ? ` <em>+${fmt(item.hours)} hrs/yr</em>` : ""}</span>`;
}

function rotateSpotlight() {
  if (latest.length < 2) return;
  spotIndex = (spotIndex + 1) % latest.length;
  renderSpotlight();
}

/** Re-runs a CSS animation by taking its class off and putting it back. */
function restart(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

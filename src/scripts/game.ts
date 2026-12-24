// @ts-nocheck
import generatorsData from "../data/generators.json";
import upgradesData from "../data/click-upgrades.json";
import config from "../data/config.json";
import es from "../data/locales/es.json";
import en from "../data/locales/en.json";

const ELON_GOAL: number = config.elonGoal;
const SAVE_KEY = "maldito-elon-save-v1";
const LANG_KEY = "maldito-elon-lang";
const OFFLINE_CAP_SEC: number = config.offlineCapHours * 3600;
const COST_GROWTH: number = config.costGrowth;

interface GeneratorDef { id: string; icon: string; nameKey: string; baseCost: number; baseRate: number; }
interface UpgradeDef { id: string; nameKey: string; cost: number; mult: number; }

// Para agregar un upgrade/negocio nuevo: SOLO agrega una entrada en
// src/data/generators.json o click-upgrades.json + su texto en
// src/data/locales/es.json y en.json. Cero código.
const GENERATORS = generatorsData as GeneratorDef[];
const CLICK_UPGRADES = upgradesData as UpgradeDef[];

type Lang = "es" | "en";
const LOCALES: Record<Lang, any> = { es, en };
function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "es" || saved === "en") return saved;
  } catch (e) {}
  return (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es";
}
let lang: Lang = detectLang();
let L: any = LOCALES[lang];       // locale activo completo
let t: any = L.ui;                // textos de UI del locale activo

function tpl(str: string, vars: Record<string, string>): string {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.split("{" + k + "}").join(v), str);
}

const MILESTONE_THRESHOLDS = [1000000, 10000000, 100000000, 1000000000, 10000000000, 100000000000, 500000000000, 900000000000];

interface SaveState {
  money: number; totalEarned: number; clicks: number; clickPower: number;
  owned: Record<string, number>; upgrades: Record<string, boolean>;
  milestonesSeen: number[]; hellSeen: boolean; startedAt: number; lastSeen: number;
}

function fresh(): SaveState {
  return { money: 0, totalEarned: 0, clicks: 0, clickPower: 1, owned: {}, upgrades: {},
           milestonesSeen: [], hellSeen: false, startedAt: Date.now(), lastSeen: Date.now() };
}

let S: SaveState = fresh();

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(msg: string) {
  const el = document.getElementById("toast")!;
  el.textContent = msg; el.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3400);
}

function fmt(n: number): string {
  const loc = L.numberLocale as string;
  if (n < 1000) return "$" + n.toLocaleString(loc, { maximumFractionDigits: n % 1 ? 1 : 0 });
  const steps = [1e12, 1e9, 1e6, 1e3];
  for (let i = 0; i < steps.length; i++) {
    if (n >= steps[i]) {
      const x = n / steps[i];
      const num = x >= 100 ? Math.round(x).toLocaleString(loc) : x.toLocaleString(loc, { maximumFractionDigits: 2 });
      return "$" + num + (x === 1 ? L.units[i][0] : L.units[i][1]);
    }
  }
  return "$" + Math.round(n);
}
function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + " " + L.timeUnits[0];
  if (s < 3600) return Math.floor(s / 60) + " " + L.timeUnits[1];
  return Math.floor(s / 3600) + " " + L.timeUnits[2];
}

function genCost(g: GeneratorDef): number { return Math.ceil(g.baseCost * Math.pow(COST_GROWTH, S.owned[g.id] || 0)); }
function genRate(g: GeneratorDef): number {
  const n = S.owned[g.id] || 0;
  return g.baseRate * n * Math.pow(2, Math.floor(n / 10)); // x2 cada 10 unidades
}
function perSec(): number { return GENERATORS.reduce((a, g) => a + genRate(g), 0); }
function genName(g: GeneratorDef): string { return L.generators[g.nameKey] || g.nameKey; }
function upgName(u: UpgradeDef): string { return (L.upgrades[u.nameKey] || {}).name || u.nameKey; }
function upgDesc(u: UpgradeDef): string { return (L.upgrades[u.nameKey] || {}).desc || ""; }

const $ = (id: string) => document.getElementById(id)!;
const shopEl = $("shop"), upgEl = $("upgrades");

function buildShop() {
  shopEl.innerHTML = GENERATORS.map((g) =>
    '<div class="item">' +
      '<div class="ico">' + g.icon + '</div>' +
      '<div class="info"><div class="name">' + genName(g) + '</div>' +
        '<div class="rate" id="rate-' + g.id + '"></div></div>' +
      '<div class="owned" id="own-' + g.id + '">0</div>' +
      '<button class="buy" id="buy-' + g.id + '"></button>' +
    '</div>').join("");
  GENERATORS.forEach((g) => $("buy-" + g.id).addEventListener("click", () => buyGen(g)));
}
function buildUpgrades() {
  upgEl.innerHTML = CLICK_UPGRADES.map((u) =>
    '<div class="upg" id="upg-' + u.id + '">' +
      '<div><div style="font-weight:700">' + upgName(u) + '</div><div class="rate">' + upgDesc(u) + '</div></div>' +
      '<button class="buy" id="buyu-' + u.id + '"></button>' +
    '</div>').join("");
  CLICK_UPGRADES.forEach((u) => $("buyu-" + u.id).addEventListener("click", () => buyUpgrade(u)));
}

function render() {
  $("balance").textContent = fmt(Math.floor(S.money));
  $("perClick").textContent = fmt(S.clickPower) + " " + t.perClickSuffix;
  $("perSec").textContent = fmt(perSec()) + " " + t.perSecSuffix;
  $("clicks").textContent = S.clicks.toLocaleString(L.numberLocale);
  const pct = Math.min(100, S.totalEarned / ELON_GOAL * 100);
  ($("bar") as HTMLElement).style.width = pct + "%";
  $("barLbl").innerHTML = tpl(t.progress, { pct: pct.toFixed(2), goal: fmt(ELON_GOAL) });
  GENERATORS.forEach((g) => {
    const cost = genCost(g), own = S.owned[g.id] || 0;
    $("own-" + g.id).textContent = String(own);
    $("rate-" + g.id).textContent = own > 0
      ? tpl(t.rateTotal, { rate: fmt(genRate(g)), cost: fmt(cost) })
      : tpl(t.rateEach, { rate: fmt(g.baseRate), cost: fmt(cost) });
    const b = $("buy-" + g.id) as HTMLButtonElement; b.disabled = S.money < cost; b.textContent = tpl(t.buy, { cost: fmt(cost) });
  });
  CLICK_UPGRADES.forEach((u) => {
    const b = $("buyu-" + u.id) as HTMLButtonElement, row = $("upg-" + u.id) as HTMLElement;
    if (S.upgrades[u.id]) { b.disabled = true; b.textContent = t.bought; row.style.opacity = ".55"; }
    else { b.disabled = S.money < u.cost; b.textContent = tpl(t.buy, { cost: fmt(u.cost) }); }
  });
}

function earn(amount: number) {
  S.money += amount; S.totalEarned += amount;
  MILESTONE_THRESHOLDS.forEach((th, i) => {
    if (S.totalEarned >= th && !S.milestonesSeen.includes(th)) { S.milestonesSeen.push(th); toast(L.milestones[i]); }
  });
  if (S.totalEarned >= ELON_GOAL && !S.hellSeen) {
    S.hellSeen = true; save();
    $("hellTxt").innerHTML = tpl(t.hellText, { money: fmt(S.totalEarned), time: fmtTime(Date.now() - S.startedAt), clicks: S.clicks.toLocaleString(L.numberLocale) });
    setTimeout(() => $("hell").classList.add("show"), 600);
  }
}

// ---------- Sonido de moneda (WebAudio, sintetizado) ----------
let audioCtx: AudioContext | null = null;
let soundOn = (() => { try { return localStorage.getItem("maldito-elon-sound") !== "off"; } catch (e) { return true; } })();
function playCoin() {
  if (!soundOn) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const t0 = audioCtx.currentTime;
    const base = 1900 + Math.random() * 500;
    [1, 1.335].forEach((f, i) => {
      const o = audioCtx!.createOscillator(), g = audioCtx!.createGain();
      o.type = "triangle"; o.frequency.value = base * f;
      const tt = t0 + i * 0.07;
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.exponentialRampToValueAtTime(0.16, tt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.22);
      o.connect(g).connect(audioCtx!.destination);
      o.start(tt); o.stop(tt + 0.25);
    });
  } catch (e) {}
}
function renderSoundBtn() { $("soundBtn").textContent = soundOn ? "🔊" : "🔇"; $("soundBtn").title = t.soundTitle; }
$("soundBtn").addEventListener("click", () => {
  soundOn = !soundOn;
  try { localStorage.setItem("maldito-elon-sound", soundOn ? "on" : "off"); } catch (e) {}
  renderSoundBtn(); if (soundOn) playCoin();
});

// ---------- Cajita: el dinero que cae se apila ----------
const pileEl = $("pile");
const pileCoins: HTMLElement[] = [];
const PILE_COLS = 14, PILE_MAX = PILE_COLS * 3;
function settleCoin() {
  const c = document.createElement("div");
  c.className = "settled";
  c.textContent = ["🪙", "💵", "🪙", "💸"][Math.floor(Math.random() * 4)];
  const n = pileCoins.length;
  const col = n % PILE_COLS, row = Math.floor(n / PILE_COLS) % 3;
  c.style.left = (col * (100 / PILE_COLS) + 1 + (Math.random() * 2 - 1)) + "%";
  c.style.bottom = (3 + row * 18) + "px";
  pileEl.appendChild(c); pileCoins.push(c);
  if (pileCoins.length > PILE_MAX) { const old = pileCoins.shift(); if (old) old.remove(); }
}

$("coin").addEventListener("click", (e: MouseEvent) => {
  S.clicks++; earn(S.clickPower); playCoin();
  const zone = $("clickZone"), r = zone.getBoundingClientRect();
  const x = (e.clientX ? e.clientX - r.left : r.width / 2) + (Math.random() * 40 - 20);
  const y = e.clientY ? e.clientY - r.top : 200;
  const f = document.createElement("div");
  f.className = "floater"; f.textContent = "+" + fmt(S.clickPower);
  f.style.left = x + "px"; f.style.top = y + "px"; f.style.setProperty("--rot", (Math.random() * 24 - 12) + "deg");
  zone.appendChild(f); setTimeout(() => f.remove(), 1000);
  const b = document.createElement("div");
  b.className = "bill"; b.textContent = ["💵", "💸", "🪙"][Math.floor(Math.random() * 3)];
  b.style.left = (x - 15 + Math.random() * 30) + "px"; b.style.top = y + "px";
  const dur = 0.9 + Math.random() * 0.7;
  b.style.animationDuration = dur + "s";
  zone.appendChild(b);
  setTimeout(() => { b.remove(); settleCoin(); playCoin(); }, dur * 1000);
  render();
});

function buyGen(g: GeneratorDef) {
  const c = genCost(g); if (S.money < c) return;
  S.money -= c; S.owned[g.id] = (S.owned[g.id] || 0) + 1;
  const n = S.owned[g.id];
  if (n % 10 === 0) toast(tpl(t.milestone2x, { name: genName(g), n: String(n) }));
  render(); save();
}
function buyUpgrade(u: UpgradeDef) {
  if (S.upgrades[u.id] || S.money < u.cost) return;
  S.money -= u.cost; S.upgrades[u.id] = true; S.clickPower *= u.mult;
  toast(tpl(t.clickUpgradeToast, { name: upgName(u), power: fmt(S.clickPower) }));
  render(); save();
}

function save() { S.lastSeen = Date.now(); try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} }
function load() {
  try {
    const raw = localStorage.getItem(SAVE_KEY); if (!raw) return;
    const data = JSON.parse(raw); S = Object.assign(fresh(), data);
    const elapsedSec = Math.min(OFFLINE_CAP_SEC, Math.max(0, (Date.now() - (S.lastSeen || Date.now())) / 1000));
    const rate = perSec();
    if (elapsedSec >= 60 && rate > 0) {
      const gained = rate * elapsedSec;
      earn(gained);
      $("offlineTxt").innerHTML = tpl(t.offlineText, { time: fmtTime(elapsedSec * 1000), gained: fmt(gained), rate: fmt(rate) });
      $("offlineModal").classList.add("show");
    }
  } catch (e) { S = fresh(); }
}
$("offlineOk").addEventListener("click", () => { $("offlineModal").classList.remove("show"); render(); save(); });
addEventListener("beforeunload", save);
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });

// ---------- Textos estáticos + selector de idioma ----------
function applyStaticTexts() {
  document.title = t.title;
  document.documentElement.lang = lang;
  $("goalLbl").textContent = fmt(ELON_GOAL);
  $("sub1").textContent = t.subtitle1;
  $("sub2").textContent = t.subtitle2;
  $("lblPerClick").textContent = t.statsPerClick;
  $("lblPerSec").textContent = t.statsPerSec;
  $("lblClicks").textContent = t.statsClicks;
  $("coinLbl").textContent = t.clickHere;
  ($("coin") as HTMLButtonElement).setAttribute("aria-label", t.clickAria);
  $("tagline").textContent = t.tagline;
  $("shopTitle").textContent = t.shopTitle;
  $("shopSub").textContent = t.shopSub;
  $("upgTitle").textContent = t.clickUpgradesTitle;
  $("upgSub").textContent = t.clickUpgradesSub;
  $("footerTxt").textContent = t.footer;
  $("hellBtn").textContent = t.resetBtn;
  $("offlineTitle").textContent = t.offlineTitle;
  $("offlineOk").textContent = t.offlineOk;
  $("hellTitle").textContent = t.hellTitle;
  $("hellBody").innerHTML = t.hellBody;
  $("hellStay").textContent = t.hellStay;
  $("hellReset").textContent = t.hellReset;
  $("trayLbl").textContent = t.trayLabel;
  ($("langEs") as HTMLElement).classList.toggle("active", lang === "es");
  ($("langEn") as HTMLElement).classList.toggle("active", lang === "en");
  renderSoundBtn();
}
function setLanguage(next: Lang) {
  lang = next; L = LOCALES[lang]; t = L.ui;
  try { localStorage.setItem(LANG_KEY, lang); } catch (e) {}
  applyStaticTexts();
  buildShop(); buildUpgrades(); render();
}
$("langEs").addEventListener("click", () => setLanguage("es"));
$("langEn").addEventListener("click", () => setLanguage("en"));

$("hellStay").addEventListener("click", () => { $("hell").classList.remove("show"); toast(t.hellStayToast); render(); });
$("hellReset").addEventListener("click", doReset);
$("hellBtn").addEventListener("click", () => {
  if (confirm(t.resetConfirm)) doReset();
});
function doReset() {
  S = fresh(); save();
  pileCoins.forEach((c) => c.remove()); pileCoins.length = 0;
  ["offlineModal", "hell"].forEach((id) => $(id).classList.remove("show"));
  buildShop(); buildUpgrades(); render();
  toast(t.resetToast);
}

applyStaticTexts();
buildShop(); buildUpgrades(); load(); render();
setInterval(() => { const r = perSec(); if (r > 0) earn(r / 10); }, 100);
setInterval(() => { render(); }, 1000);
setInterval(save, 5000);
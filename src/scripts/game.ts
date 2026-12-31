// @ts-nocheck
import generatorsData from "../data/generators.json";
import upgradesData from "../data/click-upgrades.json";
import config from "../data/config.json";
import forbesData from "../data/forbes.json";
import redemptionsData from "../data/redemptions.json";
import es from "../data/locales/es.json";
// El locale secundario (en) se carga bajo demanda en un chunk aparte:
// el arranque solo descarga el idioma activo. Ver loadLocale().

const ELON_GOAL: number = config.elonGoal;
const SAVE_KEY = "maldito-elon-save-v1";
const LANG_KEY = "maldito-elon-lang";
const INTRO_KEY = "maldito-elon-intro-seen";
const OFFLINE_CAP_SEC: number = config.offlineCapHours * 3600;
const COST_GROWTH: number = config.costGrowth;
const INCOME_SCALE: number = (config as any).incomeScale ?? 1;
const CHOP_COOLDOWN_MS: number = ((config as any).chopCooldownSec || 5) * 1000;
const buildInfo: Record<string, { until: number; dur: number }> = {};
let chopUntil = 0;
let chopDurMs = CHOP_COOLDOWN_MS;
let chopTimes: number[] = [];

interface GeneratorDef {
  id: string;
  icon: string;
  nameKey: string;
  tab: string;
  baseCost: number;
  baseRate: number;
  evil: number;
  buildSecs: number;
}
interface UpgradeDef {
  id: string;
  nameKey: string;
  cost: number;
  mult: number;
}

// Para agregar un upgrade/negocio nuevo: SOLO agrega una entrada en
// src/data/generators.json o click-upgrades.json + su texto en
// src/data/locales/es.json y en.json. Cero código.
const GENERATORS = generatorsData as GeneratorDef[];
const CLICK_UPGRADES = upgradesData as UpgradeDef[];
const FORBES_YEAR: string = (forbesData as any).asOf || "";
const FORBES: Array<{ name: string; worthUsd: number }> = [...(forbesData as any).people].sort(
  (a, b) => b.worthUsd - a.worthUsd,
);
let forbesPtr = 0;
function syncForbesPtr() {
  forbesPtr = FORBES.filter((p) => S.totalEarned >= p.worthUsd).length;
}

type Lang = "es" | "en";
const LOCALES: Record<string, any> = { es };
async function loadLocale(l: Lang): Promise<boolean> {
  if (LOCALES[l]) return true;
  try {
    LOCALES[l] = l === "en" ? (await import("../data/locales/en.json")).default : es;
    return true;
  } catch (err) {
    return false;
  }
}
function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "es" || saved === "en") return saved;
  } catch (e) {}
  return (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es";
}
let lang: Lang = detectLang();
let L: any = LOCALES[lang]; // locale activo completo
let t: any = L.ui; // textos de UI del locale activo

function tpl(str: string, vars: Record<string, string>): string {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.split("{" + k + "}").join(v), str);
}

const MILESTONE_THRESHOLDS = [
  1000000, 10000000, 100000000, 1000000000, 10000000000, 100000000000, 500000000000, 900000000000,
];

interface SaveState {
  money: number;
  totalEarned: number;
  clicks: number;
  clickPower: number;
  owned: Record<string, number>;
  upgrades: Record<string, boolean>;
  milestonesSeen: number[];
  hellSeen: boolean;
  startedAt: number;
  lastSeen: number;
  claimedEmail: string;
  claimCode: string;
  completions: Array<{ timeMs: number; clicks: number; code: string; date: number }>;
  streakDays: number;
  lastVisitDay: string;
  achievements: string[];
  botScore: number;
  runInvalid: boolean;
  karma: number;
  chops: number;
  pendingReturns: Array<{ dueAt: number; amt: number }>;
  redeemedIds: string[];
}

function fresh(): SaveState {
  return {
    money: 0,
    totalEarned: 0,
    clicks: 0,
    clickPower: 1,
    owned: {},
    upgrades: {},
    milestonesSeen: [],
    hellSeen: false,
    startedAt: Date.now(),
    lastSeen: Date.now(),
    claimedEmail: "",
    claimCode: "",
    completions: [],
    streakDays: 0,
    lastVisitDay: "",
    achievements: [],
    botScore: 0,
    runInvalid: false,
    karma: 0,
    chops: 0,
    pendingReturns: [],
    redeemedIds: [],
  };
}

let S: SaveState = fresh();

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(msg: string) {
  const el = document.getElementById("toast")!;
  el.textContent = msg;
  el.classList.add("show");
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
      const num =
        x >= 100
          ? Math.round(x).toLocaleString(loc)
          : x.toLocaleString(loc, { maximumFractionDigits: 2 });
      return "$" + num + (x === 1 ? L.units[i][0] : L.units[i][1]);
    }
  }
  return "$" + Math.round(n);
}
function fmtClock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return Math.floor(s / 3600) + ":" + p(Math.floor((s % 3600) / 60)) + ":" + p(s % 60);
}
function fmtDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + " " + L.timeUnits[0];
  if (s < 3600) return Math.floor(s / 60) + " " + L.timeUnits[1];
  if (s >= 172800) return Math.round(s / 86400).toLocaleString(L.numberLocale) + " " + t.dayWord;
  return Math.floor(s / 3600) + " h " + Math.floor((s % 3600) / 60) + " " + L.timeUnits[1];
}
function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + " " + L.timeUnits[0];
  if (s < 3600) return Math.floor(s / 60) + " " + L.timeUnits[1];
  return Math.floor(s / 3600) + " " + L.timeUnits[2];
}

function genCost(g: GeneratorDef): number {
  return Math.ceil(g.baseCost * Math.pow(COST_GROWTH, S.owned[g.id] || 0));
}
function genRate(g: GeneratorDef): number {
  const n = S.owned[g.id] || 0;
  return g.baseRate * INCOME_SCALE * n * Math.pow(2, Math.floor(n / 10)); // x2 cada 10 unidades
}
const ACHIEVEMENTS: Array<{ id: string; test: () => boolean }> = [
  { id: "firstClick", test: () => S.clicks >= 1 },
  { id: "clicks100", test: () => S.clicks >= 100 },
  { id: "clicks1000", test: () => S.clicks >= 1000 },
  { id: "firstAuto", test: () => perSec() > 0 },
  { id: "firstBuy", test: () => Object.values(S.owned).reduce((a, n) => a + n, 0) > 0 },
  { id: "idle60", test: () => perSec() > 0 && Date.now() - lastClickAt >= 60000 },
  { id: "trayBronze", test: () => S.totalEarned >= 1000000 },
];
function checkAchievements() {
  for (const a of ACHIEVEMENTS) {
    if (!S.achievements.includes(a.id) && a.test()) {
      S.achievements.push(a.id);
      toast((t.achievements || {})[a.id] || a.id);
      buzz(15);
    }
  }
}
const genTextCache = new Map<string, { own: string; rate: string; buy: string }>();
let cachedPerSec: number | null = null;
function buzz(p: number | number[]) {
  try {
    navigator.vibrate?.(p);
  } catch (e) {}
}
let frenzyUntil = 0,
  pactUntil = 0,
  debuffUntil = 0,
  debuffFactor = 1,
  sickUntil = 0,
  loanUntil = 0,
  sickDisabledUntil = 0,
  buffUntil = 0,
  buffFactor = 1,
  fireUntil = 0;
function karmaMult(): number {
  return Math.max(0.5, Math.min(1.5, 1 + (S.karma || 0) * 0.02));
}
// Cada negocio tiene su indice de maldad por unidad en generators.json ("evil").
// Hasta la cafeteria todo es 0 (inocente); el taller de impresiones 3D tambien 0: negocio legitimo.
function evilFromBusiness(): number {
  let p = 0;
  GENERATORS.forEach((g) => {
    p += (g.evil || 0) * Math.min(S.owned[g.id] || 0, 10) * 0.35;
  });
  return Math.min(70, p);
}
const LADDER_ENABLED = (config as any).evilLadderEnabled !== false;
let ladderHidden = (() => {
  try {
    if (!localStorage.getItem("maldito-elon-ladder-v2")) {
      localStorage.removeItem("maldito-elon-ladder");
      localStorage.setItem("maldito-elon-ladder-v2", "1");
      return false;
    }
    return localStorage.getItem("maldito-elon-ladder") === "off";
  } catch (e) {
    return false;
  }
})();
let ladderSig = "";
function evilStateIdx(evil: number): number {
  return evil <= -50 ? 0 : evil < -10 ? 1 : evil <= 10 ? 2 : evil < 50 ? 3 : evil < 80 ? 4 : 5;
}
function evilBucket(evil: number): number {
  const raw = Math.max(0, Math.min(29, Math.round(((evil + 15) / 110) * 29)));
  const cap =
    S.totalEarned < 1000000
      ? 9
      : S.totalEarned < 100000000
        ? 16
        : S.totalEarned < FORBES_MIN
          ? 22
          : 29;
  const floors: Array<[number, number]> = [
    [1000000000000, 28],
    [FORBES[0] ? FORBES[0].worthUsd : 342000000000, 26],
    [100000000000, 24],
    [10000000000, 20],
    [1000000000, 16],
    [100000000, 9],
    [1000000, 4],
  ];
  let floor = 0;
  for (const [th, fl] of floors) {
    if (S.totalEarned >= th) {
      floor = fl;
      break;
    }
  }
  return Math.min(cap, Math.max(raw, floor));
}
function renderLadder(bucket: number) {
  const wrap = $("evilLadderWrap") as HTMLElement;
  const stageNapkin = uiStage() === "napkin";
  wrap.style.display = !LADDER_ENABLED || ladderHidden || stageNapkin ? "none" : "";
  ($("ladderShow") as HTMLElement).style.display =
    LADDER_ENABLED && ladderHidden && !stageNapkin ? "block" : "none";
  if (!LADDER_ENABLED || ladderHidden || stageNapkin) return;
  const sig = bucket + ":" + lang;
  if (sig === ladderSig) return;
  ladderSig = sig;
  const rows = t.evilLadder || [];
  $("evilLadderList").innerHTML = rows
    .map((r: any, i: number) => {
      const cls = "lRow" + (i === bucket ? " cur" : i < bucket ? " done" : "");
      const marker = i === bucket ? '<span class="lYou">▼ ' + t.evilYou + "</span>" : "";
      return (
        '<li class="' +
        cls +
        '"><span class="lRank">#' +
        (i + 1) +
        '</span><span class="lName">' +
        r.name +
        '<span class="lDesc">' +
        r.desc +
        "</span></span>" +
        marker +
        "</li>"
      );
    })
    .join("");
  setText(
    "evilRung",
    tpl(t.evilRungNow, {
      n: String(bucket + 1),
      total: String(rows.length),
      name: (rows[bucket] || {}).name || "",
    }),
  );
  const cur = $("evilLadderList").querySelector(".lRow.cur") as HTMLElement | null;
  const det = $("evilLadder") as HTMLDetailsElement;
  if (cur && det.open) cur.scrollIntoView({ block: "nearest" });
}
function evilScore(): number {
  return Math.max(
    -100,
    Math.min(
      100,
      -15 - (S.karma || 0) * 3 + evilFromBusiness() + Math.min(35, (S.chops || 0) * 0.5),
    ),
  );
}
function hateLevel(): number {
  if (S.totalEarned < 1000000) return 0;
  const base =
    S.totalEarned >= 1e12
      ? 7
      : S.totalEarned >= 1e11
        ? 6
        : S.totalEarned >= 1e9
          ? 5
          : S.totalEarned >= 1e8
            ? 4
            : S.totalEarned >= 1e7
              ? 3
              : 2;
  const adj = Math.max(-1, Math.min(3, evilScore() / 35));
  return Math.max(0, Math.min(10, Math.round((base + adj) * 10) / 10));
}
let lastHateWhole = 0;
function effClickPow(): number {
  const now = Date.now();
  return (
    S.clickPower *
    (now < frenzyUntil ? 7 : 1) *
    (now < pactUntil ? 3 : 1) *
    (now < loanUntil ? 0.6 : 1) *
    karmaMult()
  );
}
function effPerSec(): number {
  const now = Date.now();
  return (
    perSec() *
    (now < pactUntil ? 3 : 1) *
    (now < buffUntil ? buffFactor : 1) *
    (now < debuffUntil ? debuffFactor : 1) *
    (now < loanUntil ? 0.6 : 1) *
    karmaMult()
  );
}
function streakMult(): number {
  return Math.min(1.5, 1 + 0.25 * (Math.max(1, S.streakDays || 1) - 1));
}
function dayStr(d: Date): string {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}
let lastClickAt = Date.now();
function perSec(): number {
  if (cachedPerSec === null) cachedPerSec = GENERATORS.reduce((a, g) => a + genRate(g), 0);
  return cachedPerSec;
}
function invalidateEcon() {
  cachedPerSec = null;
  genTextCache.clear();
}
function genName(g: GeneratorDef): string {
  return L.generators[g.nameKey] || g.nameKey;
}
function upgName(u: UpgradeDef): string {
  return (L.upgrades[u.nameKey] || {}).name || u.nameKey;
}
function upgDesc(u: UpgradeDef): string {
  return (L.upgrades[u.nameKey] || {}).desc || "";
}

const $ = (id: string) => document.getElementById(id)!;
const shopEl = $("shop"),
  upgEl = $("upgrades");

function buildShop() {
  shopEl.innerHTML = GENERATORS.map(
    (g) =>
      '<div class="item" id="item-' +
      g.id +
      '">' +
      '<div class="ico" id="ico-' +
      g.id +
      '">' +
      g.icon +
      "</div>" +
      '<div class="info"><div class="name" id="name-' +
      g.id +
      '">' +
      genName(g) +
      "</div>" +
      '<div class="rate" id="rate-' +
      g.id +
      '"></div><div class="mBar"><div class="mFill" id="mfill-' +
      g.id +
      '"></div></div><div class="mLbl" id="mlbl-' +
      g.id +
      '"></div></div>' +
      '<div class="owned" id="own-' +
      g.id +
      '">0</div>' +
      '<button class="buy" id="buy-' +
      g.id +
      '"></button><button class="buyX" id="buyx-' +
      g.id +
      '" type="button"></button>' +
      "</div>",
  ).join("");
  GENERATORS.forEach((g) => {
    $("buy-" + g.id).addEventListener("click", () => buyGen(g));
    $("buyx-" + g.id).addEventListener("click", () => buyGenMax(g));
  });
}
const TAB_IDS = ["workers", "millionaires", "mega"];
const TAB_MIN_COST: Record<string, number> = {};
TAB_IDS.forEach((tb) => {
  const costs = GENERATORS.filter((g) => g.tab === tb).map((g) => g.baseCost);
  TAB_MIN_COST[tb] = costs.length ? Math.min(...costs) : 0;
});
let activeTab = (() => {
  try {
    const s = localStorage.getItem("maldito-elon-tab");
    return TAB_IDS.includes(s || "") ? (s as string) : "workers";
  } catch (e) {
    return "workers";
  }
})();
function setTab(tb: string) {
  activeTab = tb;
  try {
    localStorage.setItem("maldito-elon-tab", tb);
  } catch (e) {}
  TAB_IDS.forEach((id) => {
    const b = $("tab-" + id);
    b.classList.toggle("active", id === tb);
    b.setAttribute("aria-selected", String(id === tb));
  });
  render();
}
TAB_IDS.forEach((id) => $("tab-" + id).addEventListener("click", () => setTab(id)));
function buildUpgrades() {
  upgEl.innerHTML = CLICK_UPGRADES.map(
    (u) =>
      '<div class="upg" id="upg-' +
      u.id +
      '">' +
      '<div><div style="font-weight:700">' +
      upgName(u) +
      '</div><div class="rate">' +
      upgDesc(u) +
      "</div></div>" +
      '<button class="buy" id="buyu-' +
      u.id +
      '"></button>' +
      "</div>",
  ).join("");
  CLICK_UPGRADES.forEach((u) => $("buyu-" + u.id).addEventListener("click", () => buyUpgrade(u)));
}

// Writes al DOM solo si el valor cambió: en reposo el loop no toca el layout.
const textCache = new Map<string, string>();
let renderedPct = "";
function setText(id: string, v: string) {
  if (textCache.get(id) !== v) {
    textCache.set(id, v);
    $(id).textContent = v;
  }
}
function setHTML(id: string, v: string) {
  const k = "h:" + id;
  if (textCache.get(k) !== v) {
    textCache.set(k, v);
    $(id).innerHTML = v;
  }
}
function setDisabled(id: string, d: boolean) {
  const el = $(id) as HTMLButtonElement;
  if (el.disabled !== d) el.disabled = d;
}
const TRAY_TIERS = [0, 1000000, 1000000000, 100000000000];
let lastTrayTier = -1;
const FORBES_MIN = FORBES.length ? FORBES[FORBES.length - 1].worthUsd : 1000000000;
const STAGE_ORDER: Record<string, number> = { napkin: 0, elegant: 1, mega: 2, diabolic: 3 };
let lastStage: string | null = null;
function uiStage(): string {
  if (S.totalEarned >= FORBES_MIN) return "diabolic";
  if (S.totalEarned >= 900000000) return "mega";
  if (S.totalEarned >= 1000000) return "elegant";
  return "napkin";
}
function trayTierIdx(): number {
  let i = 0;
  TRAY_TIERS.forEach((th, j) => {
    if (S.totalEarned >= th) i = j;
  });
  return i;
}
let forbesSig = "";
const unlockedSeen = new Set<string>();
let unlocksPrimed = false;
function render() {
  if (activeTab !== "workers" && S.totalEarned < (TAB_MIN_COST[activeTab] || 0))
    activeTab = "workers";
  setText("balance", fmt(Math.floor(S.money)));
  setText("perClick", fmt(effClickPow()) + " " + t.perClickSuffix);
  setText("perSec", fmt(effPerSec()) + " " + t.perSecSuffix);
  setText(
    "streakVal",
    tpl(t.streakStat, {
      days: String(Math.max(1, S.streakDays || 1)),
      mult: streakMult().toLocaleString(L.numberLocale, { maximumFractionDigits: 2 }),
    }),
  );
  setText("humanVal", S.runInvalid ? t.humanBad : t.humanOk);
  setText(
    "karmaVal",
    ((S.karma || 0) > 0 ? "😇 +" : (S.karma || 0) < 0 ? "😈 " : "😐 ") +
      (S.karma || 0) +
      " (×" +
      karmaMult().toLocaleString(L.numberLocale, { maximumFractionDigits: 2 }) +
      ")",
  );
  const sickOff = Date.now() < sickDisabledUntil;
  const coinEl = $("coin") as HTMLElement,
    miniEl = $("miniCoin") as HTMLElement,
    chopEl3 = $("chopBtn") as HTMLElement;
  if (coinEl.dataset.sick !== String(sickOff)) {
    coinEl.dataset.sick = String(sickOff);
    coinEl.classList.toggle("sickOff", sickOff);
    miniEl.classList.toggle("sickOff", sickOff);
    chopEl3.classList.toggle("sickOff", sickOff);
  }
  const evil = evilScore();
  const marker = $("evilMarker") as HTMLElement;
  const ePct = String(Math.round(((evil + 100) / 200) * 100));
  if (marker.dataset.pct !== ePct) {
    marker.dataset.pct = ePct;
    marker.style.left = ePct + "%";
  }
  const eIdx = evilStateIdx(evil);
  setText("evilState", (t.evilStates || [])[eIdx] || "");
  const evilPill = $("evilPill");
  const pillTxt = "😈 " + ((t.evilStates || [])[eIdx] || "");
  if (evilPill.textContent !== pillTxt || evilPill.dataset.v !== String(evil)) { evilPill.dataset.v = String(evil); evilPill.textContent = pillTxt; }
  const hate = hateLevel();
  setText(
    "hateVal",
    hate.toLocaleString(L.numberLocale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }) +
      "/10",
  );
  const hateFill = $("hateFill") as HTMLElement;
  const hatePct = String(Math.round(hate * 10));
  if (hateFill.dataset.pct !== hatePct) {
    hateFill.dataset.pct = hatePct;
    hateFill.style.width = hatePct + "%";
  }
  const hateWhole = Math.floor(hate);
  if (hateWhole > lastHateWhole) {
    toast(tpl(t.hateUp, { n: String(hateWhole) }));
    buzz([40, 30, 40]);
  }
  lastHateWhole = hateWhole;
  const chopEl2 = $("chopBtn") as HTMLElement;
  const megaOwned = GENERATORS.filter((g) => g.tab === "mega").reduce(
    (a, g) => a + (S.owned[g.id] || 0),
    0,
  );
  const chopOn = megaOwned > 0;
  if (chopEl2.dataset.on !== String(chopOn)) {
    chopEl2.dataset.on = String(chopOn);
    chopEl2.style.display = chopOn ? "flex" : "none";
  }
  const chopRemain = Math.max(0, chopUntil - Date.now());
  const chopPct =
    chopRemain > 0 ? String(Math.round(100 * (1 - chopRemain / Math.max(1, chopDurMs)))) : "100";
  if (chopEl2.dataset.pct !== chopPct) {
    chopEl2.dataset.pct = chopPct;
    chopEl2.style.setProperty("--p", chopPct);
  }
  if (chopEl2.disabled !== chopRemain > 0) chopEl2.disabled = chopRemain > 0;
  if (chopOn)
    setText(
      "chopGain",
      chopRemain > 0
        ? tpl(t.chopCooldown, { secs: String(Math.ceil(chopRemain / 1000)) })
        : tpl(t.chopGain, { amt: fmt(effClickPow() * 2 + effPerSec() * 2) }),
    );
  renderLadder(evilBucket(evil));
  const fireOn = Date.now() < fireUntil;
  const fireEl = $("hellFire") as HTMLElement;
  if (fireEl.dataset.on !== String(fireOn)) {
    fireEl.dataset.on = String(fireOn);
    fireEl.classList.toggle("on", fireOn);
  }
  const tier = trayTierIdx();
  if (tier !== lastTrayTier) {
    const prev = lastTrayTier;
    lastTrayTier = tier;
    ($("tray") as HTMLElement).dataset.tier = String(tier);
    setText("trayLbl", t.trayTiers[tier]);
    if (prev >= 0 && tier > prev) {
      toast(tpl(t.tierUp, { tier: t.trayTiers[tier] }));
      buzz(25);
    }
  }
  const stage = uiStage();
  if (stage !== lastStage) {
    const prevStage = lastStage;
    lastStage = stage;
    document.body.dataset.stage = stage;
    setText("coinLbl", stage === "napkin" ? t.clickWork : t.clickHere);
    if (prevStage !== null && STAGE_ORDER[stage] > STAGE_ORDER[prevStage]) {
      toast(
        stage === "diabolic" ? t.stageDiabolic : stage === "mega" ? t.stageMega : t.stageElegant,
      );
      buzz(stage === "diabolic" ? [60, 40, 60] : 30);
    }
  }
  setText("clicks", S.clicks.toLocaleString(L.numberLocale));
  setText("elapsed", fmtClock(Date.now() - S.startedAt));
  const pct = Math.min(100, (S.totalEarned / ELON_GOAL) * 100);
  const pctLog =
    S.totalEarned <= 1 ? 0 : Math.max(0, Math.min(100, (Math.log10(S.totalEarned) / 12) * 100));
  const pctStr = pctLog.toFixed(1);
  if (renderedPct !== pctStr) {
    renderedPct = pctStr;
    ($("bar") as HTMLElement).style.width = pctLog + "%";
    ($("journeyRocket") as HTMLElement).style.left = pctLog + "%";
  }
  setText("balanceMini", fmt(Math.floor(S.money)));
  setText("perSecMini", fmt(effPerSec()) + " " + t.perSecSuffix);
  setText("pctMini", pctStr + "%");
  setHTML("barLbl", tpl(t.progress, { pct: pct.toFixed(2), goal: fmt(ELON_GOAL) }));
  const remaining = ELON_GOAL - S.totalEarned;
  if (remaining <= 0) {
    setHTML("etaLbl", t.etaDone);
  } else {
    const nowMs = Date.now();
    while (clickTimes.length && nowMs - clickTimes[0] > 15000) clickTimes.shift();
    const clickIncome = (clickTimes.length / 15) * effClickPow();
    const rateNow = effPerSec() + clickIncome;
    setHTML(
      "etaLbl",
      rateNow > 0
        ? tpl(t.etaText, { time: fmtDuration((remaining / rateNow) * 1000) })
        : t.etaInfinite,
    );
  }
  const passed = FORBES.filter((p) => S.totalEarned >= p.worthUsd);
  const nextForbes = [...FORBES].reverse().find((p) => S.totalEarned < p.worthUsd);
  setHTML(
    "forbesNext",
    nextForbes
      ? tpl(t.forbesNext, {
          name: nextForbes.name,
          amount: fmt(nextForbes.worthUsd),
          left: fmt(nextForbes.worthUsd - S.totalEarned),
        })
      : t.forbesNextAll,
  );
  setHTML(
    "forbesCount",
    tpl(t.forbesCount, { n: String(passed.length), total: String(FORBES.length) }),
  );
  const sig = passed
    .slice(0, 3)
    .map((p) => p.name)
    .join("|");
  if (sig !== forbesSig) {
    forbesSig = sig;
    setHTML(
      "forbesList",
      passed
        .slice(0, 3)
        .map((p) => "<li>✓ " + p.name + " · " + fmt(p.worthUsd) + "</li>")
        .join(""),
    );
  }
  const affordableTabs: Record<string, boolean> = {};
  GENERATORS.forEach((g) => {
    const cost = genCost(g),
      own = S.owned[g.id] || 0;
    const key = g.id + ":" + own + ":" + lang;
    const evilTag = (g.evil || 0) > 0 ? " · 😈+" + g.evil : "";
    let cached = genTextCache.get(key);
    if (!cached) {
      cached = {
        own: String(own),
        rate:
          (own > 0
            ? tpl(t.rateTotal, { rate: fmt(genRate(g)), cost: fmt(cost) })
            : tpl(t.rateEach, { rate: fmt(g.baseRate), cost: fmt(cost) })) + evilTag,
        buy: tpl(t.buy, { cost: fmt(cost) }),
      };
      genTextCache.set(key, cached);
    }
    const locked = own === 0 && g.baseCost > Math.max(10000, S.totalEarned * 10);
    const itemEl = $("item-" + g.id);
    if (itemEl.classList.contains("locked") !== locked) itemEl.classList.toggle("locked", locked);
    const showItem = g.tab === activeTab;
    if (itemEl.dataset.show !== String(showItem)) {
      itemEl.dataset.show = String(showItem);
      itemEl.style.display = showItem ? "" : "none";
    }
    if (!locked && S.money >= cost) affordableTabs[g.tab] = true;
    setText("name-" + g.id, locked ? "???" : genName(g));
    setText("ico-" + g.id, locked ? "🔒" : g.icon);
    setText("own-" + g.id, cached.own);
    setText("rate-" + g.id, locked ? t.lockedRate : cached.rate);
    const bInfo = buildInfo[g.id];
    const building = !!bInfo && Date.now() < bInfo.until;
    const buyEl = $("buy-" + g.id) as HTMLButtonElement;
    if (building && bInfo) {
      const remainMs = bInfo.until - Date.now();
      const pctB = String(Math.round(100 * (1 - remainMs / bInfo.dur)));
      if (buyEl.dataset.pct !== pctB) {
        buyEl.dataset.pct = pctB;
        buyEl.style.setProperty("--p", pctB);
      }
      setText("buy-" + g.id, tpl(t.constructing, { secs: String(Math.ceil(remainMs / 1000)) }));
      setDisabled("buy-" + g.id, true);
      buyEl.classList.add("constructing");
    } else {
      if (buyEl.dataset.pct !== "0") {
        buyEl.dataset.pct = "0";
        buyEl.style.setProperty("--p", "0");
      }
      if (buyEl.classList.contains("constructing")) buyEl.classList.remove("constructing");
      setText("buy-" + g.id, cached.buy);
      setDisabled("buy-" + g.id, locked || S.money < cost);
    }
    const qNow = bulkQuote(g);
    const bxEl = $("buyx-" + g.id) as HTMLElement;
    const showBx = !building && qNow.n >= 2;
    if (bxEl.dataset.show !== String(showBx)) {
      bxEl.dataset.show = String(showBx);
      bxEl.style.display = showBx ? "" : "none";
    }
    setText("buyx-" + g.id, "x" + qNow.n);
    setDisabled("buyx-" + g.id, building || qNow.n < 1);
    const mTarget = (Math.floor(own / 10) + 1) * 10;
    const fillEl = $("mfill-" + g.id) as HTMLElement;
    const pctM = String(Math.round(((own % 10) / 10) * 100));
    if (fillEl.dataset.pct !== pctM) {
      fillEl.dataset.pct = pctM;
      fillEl.style.width = pctM + "%";
    }
    setText(
      "mlbl-" + g.id,
      tpl(t.milestoneProgress, {
        owned: String(own),
        target: String(mTarget),
        left: String(mTarget - own),
      }),
    );
    if (!locked) {
      if (unlocksPrimed && !unlockedSeen.has(g.id)) {
        unlockedSeen.add(g.id);
        toast(tpl(t.unlockedToast, { name: genName(g) }));
        buzz(20);
      } else unlockedSeen.add(g.id);
    }
  });
  TAB_IDS.forEach((tb) => {
    const btn = $("tab-" + tb) as HTMLButtonElement,
      has = !!affordableTabs[tb];
    if (btn.dataset.aff !== String(has)) {
      btn.dataset.aff = String(has);
      btn.classList.toggle("hasAffordable", has);
    }
    const unlocked = S.totalEarned >= (TAB_MIN_COST[tb] || 0);
    if (btn.disabled === unlocked) btn.disabled = !unlocked;
    if (btn.dataset.locked !== String(unlocked)) {
      btn.dataset.locked = String(unlocked);
      btn.style.display = unlocked ? "" : "none";
    }
    btn.classList.toggle("active", tb === activeTab);
    btn.setAttribute("aria-selected", String(tb === activeTab));
  });
  if (!unlocksPrimed) unlocksPrimed = true;
  CLICK_UPGRADES.forEach((u) => {
    const bought = !!S.upgrades[u.id];
    setText("buyu-" + u.id, bought ? t.bought : tpl(t.buy, { cost: fmt(u.cost) }));
    setDisabled("buyu-" + u.id, bought || S.money < u.cost);
    const row = $("upg-" + u.id) as HTMLElement,
      want = bought ? ".75" : "";
    if (row.style.opacity !== want) row.style.opacity = want;
  });
}

let nextMilestoneIdx = 0;
function syncMilestonePointer() {
  const i = MILESTONE_THRESHOLDS.findIndex((th) => !S.milestonesSeen.includes(th));
  nextMilestoneIdx = i < 0 ? MILESTONE_THRESHOLDS.length : i;
}
function earn(amount: number) {
  S.money += amount;
  S.totalEarned += amount;
  while (
    nextMilestoneIdx < MILESTONE_THRESHOLDS.length &&
    S.totalEarned >= MILESTONE_THRESHOLDS[nextMilestoneIdx]
  ) {
    S.milestonesSeen.push(MILESTONE_THRESHOLDS[nextMilestoneIdx]);
    toast(L.milestones[nextMilestoneIdx]);
    nextMilestoneIdx++;
  }
  if (S.totalEarned >= ELON_GOAL && !S.hellSeen) {
    S.hellSeen = true;
    S.completions.push({
      timeMs: Date.now() - S.startedAt,
      clicks: S.clicks,
      code: "",
      date: Date.now(),
    });
    save();
    renderHall();
    buzz([80, 40, 80]);
    $("hellTxt").innerHTML = tpl(t.hellText, {
      money: fmt(S.totalEarned),
      time: fmtTime(Date.now() - S.startedAt),
      clicks: S.clicks.toLocaleString(L.numberLocale),
    });
    refreshClaimUI();
    fillEndStats();
    setTimeout(() => $("hell").classList.add("show"), 600);
  }
  checkAchievements();
  while (forbesPtr < FORBES.length) {
    const targetForbes = FORBES[FORBES.length - 1 - forbesPtr];
    if (S.totalEarned < targetForbes.worthUsd) break;
    toast(tpl(t.forbesPassed, { name: targetForbes.name }));
    buzz(20);
    forbesPtr++;
    forbesSig = "";
  }
}

// ---------- Sonido de moneda (WebAudio, sintetizado) ----------
let audioCtx: AudioContext | null = null;
let soundOn = (() => {
  try {
    return localStorage.getItem("maldito-elon-sound") !== "off";
  } catch (e) {
    return true;
  }
})();
function ensureAudio(): AudioContext | null {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    return audioCtx;
  } catch (e) {
    return null;
  }
}
function playCoin() {
  if (!soundOn) return;
  try {
    if (!ensureAudio()) return;
    const t0 = audioCtx.currentTime;
    const base = 1900 + Math.random() * 500;
    [1, 1.335].forEach((f, i) => {
      const o = audioCtx!.createOscillator(),
        g = audioCtx!.createGain();
      o.type = "triangle";
      o.frequency.value = base * f;
      const tt = t0 + i * 0.07;
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.exponentialRampToValueAtTime(0.16, tt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.22);
      o.connect(g).connect(audioCtx!.destination);
      o.start(tt);
      o.stop(tt + 0.25);
    });
  } catch (e) {}
}
function playEvilLaughSynth() {
  if (!soundOn) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  try {
    const t0 = ctx.currentTime;
    for (let i = 0; i < 6; i++) {
      const o = ctx.createOscillator(),
        g = ctx.createGain(),
        f = ctx.createBiquadFilter();
      o.type = "sawtooth";
      const at = t0 + i * 0.13;
      const base = 340 - i * 22;
      o.frequency.setValueAtTime(base, at);
      o.frequency.exponentialRampToValueAtTime(base * 0.55, at + 0.1);
      f.type = "bandpass";
      f.frequency.value = 900;
      f.Q.value = 1.2;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.11);
      o.connect(f);
      f.connect(g);
      g.connect(ctx.destination);
      o.start(at);
      o.stop(at + 0.14);
    }
  } catch (e) {}
}
const evilAudio = new Audio("/audio/risa-diabolica.mp3");
evilAudio.preload = "auto";
function playEvilLaugh() {
  if (!soundOn) return;
  try {
    evilAudio.currentTime = 0;
    const p = evilAudio.play();
    if (p && typeof p.catch === "function") p.catch(() => playEvilLaughSynth());
  } catch (e) {
    playEvilLaughSynth();
  }
}
function renderSoundBtn() {
  $("soundBtn").textContent = soundOn ? "🔊" : "🔇";
  $("soundBtn").title = t.soundTitle;
}
$("soundBtn").addEventListener("click", () => {
  soundOn = !soundOn;
  try {
    localStorage.setItem("maldito-elon-sound", soundOn ? "on" : "off");
  } catch (e) {}
  renderSoundBtn();
  if (soundOn) playCoin();
});

// ---------- Cajita: el dinero que cae se apila ----------
let activeFx = 0; // tope de nodos FX vivos: spam de clics no crea DOM infinito
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const pileEl = $("pile");
const pileCoins: HTMLElement[] = [];
const PILE_COLS = 14,
  PILE_MAX = PILE_COLS * 3;
function moneyEl(kind: string, cls: string): HTMLElement {
  const d = document.createElement("div");
  d.className = cls + " " + kind;
  const s = document.createElement("span");
  s.textContent = "$";
  d.appendChild(s);
  return d;
}
function settleCoin() {
  const c = moneyEl(
    uiStage() === "elegant" || uiStage() === "mega"
      ? "settledNote"
      : Math.random() < 0.7
        ? "settledCoin"
        : "settledNote",
    "settled",
  );
  const n = pileCoins.length;
  const col = n % PILE_COLS,
    row = Math.floor(n / PILE_COLS) % 3;
  c.style.left = col * (100 / PILE_COLS) + 1 + (Math.random() * 2 - 1) + "%";
  c.style.bottom = 3 + row * 18 + "px";
  pileEl.appendChild(c);
  pileCoins.push(c);
  if (pileCoins.length > PILE_MAX) {
    const old = pileCoins.shift();
    if (old) old.remove();
  }
}
// Al recargar, la cajita se reconstruye desde la fortuna total (sin guardar
// posiciones): escala logaritmica dentro de cada nivel de cajita.
function rebuildPileFromProgress() {
  pileCoins.forEach((c) => c.remove());
  pileCoins.length = 0;
  const tier = trayTierIdx();
  const segCum = [8, 18, 30, 42];
  const lows = [1, 1000000, 1000000000, 100000000000];
  const highs = [1000000, 1000000000, 100000000000, 1000000000000];
  const total = Math.max(1, S.totalEarned);
  let frac =
    (Math.log10(total) - Math.log10(lows[tier])) /
    (Math.log10(highs[tier]) - Math.log10(lows[tier]));
  frac = Math.max(0, Math.min(1, frac));
  const prev = tier === 0 ? 0 : segCum[tier - 1];
  const target = Math.min(PILE_MAX, prev + Math.floor(frac * (segCum[tier] - prev)));
  const kinds = ["settledCoin", "settledNote", "settledCoin", "settledCoin"];
  for (let i = 0; i < target; i++) {
    const c = moneyEl(
      uiStage() === "elegant" || uiStage() === "mega" ? "settledNote" : kinds[i % 4],
      "settled",
    );
    const col = i % PILE_COLS,
      row = Math.floor(i / PILE_COLS) % 3;
    const jitter = (((i * 37) % 5) - 2) * 0.4;
    c.style.left = col * (100 / PILE_COLS) + 1 + jitter + "%";
    c.style.bottom = 3 + row * 18 + "px";
    pileEl.appendChild(c);
    pileCoins.push(c);
  }
}

let nextGoldenClick = 40 + Math.floor(Math.random() * 80);
let goldenActive = false;
function spawnGolden(zone: HTMLElement) {
  goldenActive = true;
  const b = document.createElement("div");
  b.className = "bill golden" + (REDUCED_MOTION ? " gentle" : "");
  b.textContent = "💰";
  const gStage = uiStage();
  const gSize = gStage === "napkin" ? 48 : gStage === "elegant" ? 144 : gStage === "mega" ? 200 : 240;
  b.style.left = 20 + Math.random() * Math.max(40, zone.clientWidth - gSize - 10) + "px";
  b.style.width = gSize + "px";
  b.style.height = gSize + "px";
  b.style.fontSize = Math.round(gSize * 0.75) + "px";
  b.style.top = "6px";
  b.style.animationDuration = (gStage === "napkin" ? 2.2 : gStage === "elegant" ? 4 : gStage === "mega" ? 4.5 : 5) + "s";
  let goldenDone = false;
  const finish = (caught: boolean) => {
    if (goldenDone) return;
    goldenDone = true;
    b.remove();
    goldenActive = false;
    nextGoldenClick = S.clicks + 60 + Math.floor(Math.random() * 120);
    if (caught) {
      frenzyUntil = Date.now() + 30000;
      settleCoin();
      settleCoin();
      settleCoin();
      buzz(45);
      playCoin();
      toast(t.goldenToast);
      render();
    } else {
      settleCoin();
    }
  };
  b.addEventListener("animationend", () => finish(false), { once: true });
  b.addEventListener("pointerdown", (ev: PointerEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    finish(true);
  });
  b.addEventListener("click", (ev: MouseEvent) => {
    ev.stopPropagation();
    finish(true);
  });
  zone.appendChild(b);
}
function fallingKind(): string {
  return uiStage() === "elegant" || uiStage() === "mega"
    ? "noteFall"
    : Math.random() < 0.5
      ? "coinFall"
      : "noteFall";
}
function doCoinClick(e: MouseEvent) {
  if (!e.isTrusted) return; // clicks sintetizados por JS no cuentan jamas
  if (Date.now() < sickDisabledUntil) return; // enfermo en cama: boton bloqueado
  lastClickAt = Date.now();
  S.clicks++;
  clickTimes.push(Date.now());
  earn(effClickPow());
  playCoin();
  const zoneEl = $("clickZone");
  if (!goldenActive && S.clicks >= nextGoldenClick) spawnGolden(zoneEl);
  const zone = $("clickZone"),
    r = zone.getBoundingClientRect();
  const x = Math.max(
    10,
    Math.min(
      r.width - 40,
      (e.clientX ? e.clientX - r.left : r.width / 2) + (Math.random() * 40 - 20),
    ),
  );
  const y = Math.max(10, Math.min(r.height - 90, e.clientY ? e.clientY - r.top : 200));
  if (activeFx < 24) {
    activeFx++;
    const f = document.createElement("div");
    f.className = "floater" + (REDUCED_MOTION ? " gentle" : "");
    f.textContent = "+" + fmt(effClickPow());
    f.style.left = x + "px";
    f.style.top = y + "px";
    f.style.setProperty("--rot", Math.random() * 24 - 12 + "deg");
    let fDone = false;
    const fFinish = () => {
      if (fDone) return;
      fDone = true;
      f.remove();
      activeFx--;
    };
    f.addEventListener("animationend", fFinish, { once: true });
    setTimeout(fFinish, REDUCED_MOTION ? 700 : 1200);
    zone.appendChild(f);
  }
  const billCount =
    uiStage() === "napkin"
      ? 3
      : uiStage() === "elegant"
        ? 15
        : uiStage() === "mega"
          ? 30
          : 45;
  for (let bi = 0; bi < billCount; bi++) {
    if (activeFx >= 180) break;
    activeFx++;
    const b = moneyEl(fallingKind(), "bill");
    if (REDUCED_MOTION) b.classList.add("gentle");
    b.style.left =
      Math.max(4, Math.min(zone.clientWidth - 60, x - 15 + (Math.random() * 150 - 75))) + "px";
    b.style.top = Math.max(0, y + Math.random() * 24 - 8) + "px";
    const dur = 0.9 + Math.random() * 0.9;
    const delay = bi * 0.015;
    b.style.animationDuration = dur + "s";
    b.style.animationDelay = delay + "s";
    let bDone = false;
    const bFinish = () => {
      if (bDone) return;
      bDone = true;
      b.remove();
      activeFx--;
      settleCoin();
      if (Math.random() < 1 / Math.max(1, billCount)) playCoin();
    };
    b.addEventListener("animationend", bFinish, { once: true });
    setTimeout(bFinish, (dur + delay) * 1000 + 600);
    zone.appendChild(b);
  }
  render();
}
// ---------- Verificacion de clic humano (anti-scripts / anti-automatizadores) ----------
// Solo cuentan parejas reales pointerdown->pointerup: duracion humana,
// ritmo irregular, posicion variable y movimiento de puntero reciente.
// Esto detiene JS (isTrusted=false) y auto-clickers comunes; un cliente
// modificado siempre puede falsificar senales locales (ver claimEndpoint).
const pressMap = new Map<number, { t: number }>();
let lastMoveAt = 0,
  lastCountedAt = 0,
  samePosStreak = 0,
  lastClickX = -9999,
  lastClickY = -9999;
const clickIntervals: number[] = [];
let periodicScored = false;
const clickTimes: number[] = [];
function addBotPoints(n: number) {
  if (S.runInvalid) return;
  S.botScore += n;
  if (S.botScore >= 100) {
    S.runInvalid = true;
    toast(t.botDetected);
    buzz([40, 40, 40]);
    save();
    refreshClaimUI();
  }
}
function humanPressOk(e: PointerEvent, p: { t: number } | undefined): boolean {
  if (!e.isTrusted || document.hidden || S.runInvalid) return false;
  const now = performance.now();
  if (p && now - p.t < 12) addBotPoints(5);
  if (lastCountedAt && now - lastCountedAt < 20) {
    addBotPoints(5);
    return false;
  }
  // Mouse quieto sobre la moneda y siempre al centro: comportamiento HUMANO
  // normal al clickear rapido. No suma puntos (solo se registra la racha).
  if (Math.abs(e.clientX - lastClickX) <= 2 && Math.abs(e.clientY - lastClickY) <= 2)
    samePosStreak++;
  else samePosStreak = 0;
  lastClickX = e.clientX;
  lastClickY = e.clientY;
  if (lastCountedAt) {
    clickIntervals.push(now - lastCountedAt);
    if (clickIntervals.length > 24) clickIntervals.shift();
    const last19 = clickIntervals.slice(-19);
    if (last19.length >= 19 && last19.reduce((a, b) => a + b, 0) < 700) addBotPoints(10);
    const arr = clickIntervals.slice(-16);
    if (arr.length >= 12) {
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      if (mean > 0 && mean < 150) {
        const sd = Math.sqrt(arr.reduce((a, b) => a + (b - mean) * (b - mean), 0) / arr.length);
        if (sd / mean < 0.015) {
          if (!periodicScored) {
            addBotPoints(10);
            periodicScored = true;
          }
        } else if (sd / mean >= 0.05) periodicScored = false;
      } else periodicScored = false;
    }
  }
  lastCountedAt = now;
  return !S.runInvalid;
}
function doChopClick(e: MouseEvent) {
  if (!e.isTrusted || document.hidden || S.runInvalid) return;
  if (Date.now() < sickDisabledUntil) return;
  if (Date.now() < chopUntil) return;
  if (!GENERATORS.some((g) => g.tab === "mega" && (S.owned[g.id] || 0) > 0)) return;
  lastClickAt = Date.now();
  const nowMs = Date.now();
  chopTimes = chopTimes.filter((t) => nowMs - t < 120000);
  chopDurMs = Math.min(60000, CHOP_COOLDOWN_MS + chopTimes.length * 1000);
  chopTimes.push(nowMs);
  chopUntil = nowMs + chopDurMs;
  const gain = effClickPow() * 2 + effPerSec() * 2;
  S.chops = (S.chops || 0) + 1;
  earn(gain);
  playCoin();
  buzz(25);
  const zone = $("clickZone"),
    zr = zone.getBoundingClientRect(),
    br = ($("chopBtn") as HTMLElement).getBoundingClientRect();
  const cx = br.left - zr.left + br.width / 2,
    cy = br.top - zr.top;
  if (activeFx < 24) {
    activeFx++;
    const b = moneyEl(fallingKind(), "bill");
    if (REDUCED_MOTION) b.classList.add("gentle");
    b.style.left = Math.max(4, cx - 20 + Math.random() * 40) + "px";
    b.style.top = Math.max(0, cy - 30) + "px";
    const dur = 0.9 + Math.random() * 0.8;
    b.style.animationDuration = dur + "s";
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      b.remove();
      activeFx--;
      settleCoin();
      playCoin();
    };
    b.addEventListener("animationend", fin, { once: true });
    setTimeout(fin, dur * 1000 + 600);
    zone.appendChild(b);
  }
  render();
}
function attachHumanCoin(id: string, cb: (e: MouseEvent) => void = doCoinClick) {
  const el = $(id);
  el.addEventListener("pointerdown", (e: PointerEvent) => {
    pressMap.set(e.pointerId, { t: performance.now() });
    if (soundOn) ensureAudio();
  });
  el.addEventListener("pointerup", (e: PointerEvent) => {
    const p = pressMap.get(e.pointerId);
    pressMap.delete(e.pointerId);
    if (humanPressOk(e, p)) cb(e);
  });
  el.addEventListener("pointercancel", (e: PointerEvent) => {
    pressMap.delete(e.pointerId);
  });
  // Respaldo teclado/switches accesibles: click confiable sin pointer (detail 0).
  el.addEventListener("click", (e: MouseEvent) => {
    if (e.detail === 0 && e.isTrusted && !document.hidden && !S.runInvalid) cb(e);
  });
}
attachHumanCoin("coin");
attachHumanCoin("miniCoin");
attachHumanCoin("chopBtn", doChopClick);
// Sin menu de clic derecho en la pagina (excepto campos de texto, para pegar el correo)
addEventListener("contextmenu", (e: MouseEvent) => {
  const tEl = e.target as HTMLElement;
  if (tEl && (tEl.tagName === "INPUT" || tEl.tagName === "TEXTAREA")) return;
  e.preventDefault();
});
addEventListener(
  "pointermove",
  (e: PointerEvent) => {
    if (e.pointerType === "mouse" || e.pointerType === "pen") lastMoveAt = performance.now();
  },
  { passive: true },
);

function bulkQuote(g: GeneratorDef): { n: number; total: number } {
  let n = 0,
    total = 0;
  const owned = S.owned[g.id] || 0;
  while (n < 1000) {
    const c = Math.ceil(g.baseCost * Math.pow(COST_GROWTH, owned + n));
    if (total + c > S.money) break;
    total += c;
    n++;
  }
  return { n, total };
}
function buyGenMax(g: GeneratorDef) {
  if (buildInfo[g.id] && Date.now() < buildInfo[g.id].until) return;
  const q = bulkQuote(g);
  if (q.n < 1) return;
  const before = S.owned[g.id] || 0;
  S.money -= q.total;
  S.owned[g.id] = before + q.n;
  const durMax = Math.min(180000, (g.buildSecs || 3) * q.n * 1000);
  buildInfo[g.id] = { until: Date.now() + durMax, dur: durMax };
  invalidateEcon();
  if (g.tab !== "workers") playEvilLaugh();
  const milestone = Math.floor((before + q.n) / 10);
  if (milestone > Math.floor(before / 10))
    toast(tpl(t.milestone2x, { name: genName(g), n: String(milestone * 10) }));
  checkAchievements();
  render();
  save();
}
function buyGen(g: GeneratorDef) {
  if (buildInfo[g.id] && Date.now() < buildInfo[g.id].until) return;
  const c = genCost(g);
  if (S.money < c) return;
  S.money -= c;
  S.owned[g.id] = (S.owned[g.id] || 0) + 1;
  const dur1 = (g.buildSecs || 3) * 1000;
  buildInfo[g.id] = { until: Date.now() + dur1, dur: dur1 };
  invalidateEcon();
  if (g.tab !== "workers") playEvilLaugh();
  const n = S.owned[g.id];
  if (n % 10 === 0) toast(tpl(t.milestone2x, { name: genName(g), n: String(n) }));
  checkAchievements();
  render();
  save();
}
function buyUpgrade(u: UpgradeDef) {
  if (S.upgrades[u.id] || S.money < u.cost) return;
  S.money -= u.cost;
  S.upgrades[u.id] = true;
  S.clickPower *= u.mult;
  toast(tpl(t.clickUpgradeToast, { name: upgName(u), power: fmt(S.clickPower) }));
  render();
  save();
}

function save() {
  S.lastSeen = Date.now();
  S.pendingReturns = pendingReturns;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(S));
  } catch (e) {}
}
function load() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) {
      S.lastVisitDay = dayStr(new Date());
      S.streakDays = 1;
      save();
      return;
    }
    const data = JSON.parse(raw);
    S = Object.assign(fresh(), data);
    syncMilestonePointer();
    syncForbesPtr();
    pendingReturns = Array.isArray(S.pendingReturns) ? S.pendingReturns : [];
    if (S.runInvalid && (S.botScore || 0) < 200) {
      S.runInvalid = false;
      S.botScore = 0;
    } // rescate: scores viejos venian de reglas mas estrictas
    const today = dayStr(new Date());
    if (S.lastVisitDay !== today) {
      const y = dayStr(new Date(Date.now() - 86400000));
      S.streakDays = S.lastVisitDay === y ? (S.streakDays || 0) + 1 : 1;
      S.lastVisitDay = today;
    }
    const elapsedSec = Math.min(
      OFFLINE_CAP_SEC,
      Math.max(0, (Date.now() - (S.lastSeen || Date.now())) / 1000),
    );
    const rate = perSec();
    if (elapsedSec >= 60 && rate > 0) {
      const gained = rate * elapsedSec * streakMult();
      earn(gained);
      let txt = tpl(t.offlineText, {
        time: fmtTime(elapsedSec * 1000),
        gained: fmt(gained),
        rate: fmt(rate),
      });
      if (S.streakDays > 1)
        txt +=
          "<br>" +
          tpl(t.streakBonusLine, {
            days: String(S.streakDays),
            mult: streakMult().toLocaleString(L.numberLocale, { maximumFractionDigits: 2 }),
          });
      $("offlineTxt").innerHTML = txt;
      $("offlineModal").classList.add("show");
    }
    save();
  } catch (e) {
    S = fresh();
  }
}
$("offlineOk").addEventListener("click", () => {
  $("offlineModal").classList.remove("show");
  render();
  save();
});
addEventListener("beforeunload", save);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) save();
});

// ---------- Reclamo del Art Toy (primero en llegar al billón) ----------
function fillEndStats() {
  const ownedTotal = Object.values(S.owned).reduce((a, n) => a + n, 0);
  const evil = evilScore();
  const bucket = evilBucket(evil);
  const rows: Array<[string, string]> = [
    [t.endClicks, S.clicks.toLocaleString(L.numberLocale)],
    [t.endTime, fmtDuration(Date.now() - S.startedAt)],
    [t.endMoney, fmt(S.totalEarned)],
    [t.endEvil, (t.evilStates || [])[evilStateIdx(evil)] || String(Math.round(evil))],
    [t.endRung, "#" + (bucket + 1) + " /30"],
    [t.endBusinesses, String(ownedTotal)],
    [t.endChops, String(S.chops || 0)],
    [t.endHate, hateLevel().toLocaleString(L.numberLocale, { maximumFractionDigits: 1 }) + "/10"],
    [t.endKarma, ((S.karma || 0) > 0 ? "+" : "") + (S.karma || 0)],
  ];
  $("endStatsGrid").innerHTML = rows
    .map((r) => '<div class="endRow"><span>' + r[0] + "</span><b>" + r[1] + "</b></div>")
    .join("");
}
function refreshClaimUI() {
  const form = $("claimForm"),
    msg = $("claimMsg");
  if (S.runInvalid) {
    form.style.display = "none";
    msg.classList.add("error");
    msg.innerHTML = t.claimBlocked;
  } else if (S.claimCode) {
    form.style.display = "none";
    msg.classList.remove("error");
    msg.innerHTML = tpl(t.claimDone, { code: S.claimCode });
  } else {
    form.style.display = "";
    msg.textContent = "";
  }
}
$("claimForm").addEventListener("submit", (e: Event) => {
  e.preventDefault();
  if (S.runInvalid) {
    const m = $("claimMsg");
    m.textContent = t.claimBlocked;
    m.classList.add("error");
    return;
  }
  const input = $("claimEmail") as HTMLInputElement;
  const email = input.value.trim();
  const msg = $("claimMsg");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    msg.textContent = t.claimInvalid;
    msg.classList.add("error");
    return;
  }
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  S.claimedEmail = email;
  S.claimCode = "ELON-" + rand;
  save();
  const endpoint = (config as any).claimEndpoint as string;
  if (endpoint) {
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        code: S.claimCode,
        totalEarned: Math.floor(S.totalEarned),
        clicks: S.clicks,
        timeMs: Date.now() - S.startedAt,
        humanVerified: !S.runInvalid,
        botScore: S.botScore,
        lang,
        claimedAt: new Date().toISOString(),
      }),
    }).catch(() => {});
  }
  msg.classList.remove("error");
  msg.innerHTML = tpl(t.claimSuccess, { code: S.claimCode });
  $("claimForm").style.display = "none";
  const last = S.completions[S.completions.length - 1];
  if (last && !last.code) last.code = S.claimCode;
  save();
  renderHall();
});

// ---------- Salón de la vergüenza: tiempos para llegar al billón ----------
let globalEntries: Array<{ timeMs: number; clicks: number; code: string; date: number }> = [];
async function fetchGlobalHall() {
  const ep = (config as any).leaderboardEndpoint as string;
  if (!ep) return;
  try {
    const res = await fetch(ep, { cache: "no-store" });
    const data = await res.json();
    const arr = Array.isArray(data) ? data : data.entries;
    if (Array.isArray(arr)) {
      globalEntries = arr
        .filter((e: any) => e && typeof e.timeMs === "number")
        .map((e: any) => ({
          timeMs: e.timeMs,
          clicks: e.clicks || 0,
          code: e.code || "",
          date: e.date || 0,
        }));
    }
  } catch (err) {}
}
function renderHall() {
  const rows = [...S.completions, ...globalEntries].sort((a, b) => a.timeMs - b.timeMs);
  const list = $("hallList");
  if (!rows.length) {
    list.innerHTML = '<li style="justify-content:center;color:var(--mut)">' + t.hallEmpty + "</li>";
    return;
  }
  const latestDate = Math.max(...rows.map((r) => r.date));
  list.innerHTML = rows
    .slice(0, 15)
    .map((r, i) => {
      const code = r.code ? r.code : "—";
      const date = r.date ? new Date(r.date).toLocaleDateString(L.numberLocale) : "";
      const latest = r.date === latestDate && latestDate > 0 ? ' class="hLatest"' : "";
      return (
        "<li" +
        latest +
        '><span class="hRank">' +
        (i === 0 ? "👑" : "#" + (i + 1)) +
        '</span><span class="hTime">' +
        fmtDuration(r.timeMs) +
        '</span><span class="hMeta">' +
        r.clicks.toLocaleString(L.numberLocale) +
        " " +
        t.clicksWord +
        (date ? " · " + date : "") +
        '</span><span class="hMeta" style="flex:none;text-align:right">' +
        code +
        "</span></li>"
      );
    })
    .join("");
}

// ---------- Modal Forbes: lista completa con tu posicion ----------
function buildForbesModal() {
  const rows = [
    ...FORBES.map((p) => ({ name: p.name, worth: p.worthUsd, you: false })),
    { name: t.forbesYou, worth: S.totalEarned, you: true },
  ].sort((a, b) => b.worth - a.worth);
  $("forbesFullList").innerHTML = rows
    .map((r, i) => {
      const passed = !r.you && S.totalEarned >= r.worth;
      const state = r.you
        ? ""
        : passed
          ? t.forbesBeaten
          : tpl(t.forbesLeft, { left: fmt(r.worth - S.totalEarned) });
      const cls = "fRow" + (r.you ? " youRow" : passed ? " passed" : "");
      return (
        '<li class="' +
        cls +
        '"><span class="fRank">#' +
        (i + 1) +
        '</span><span class="fName">' +
        r.name +
        '</span><span class="fWorth">' +
        fmt(r.worth) +
        '</span><span class="fState">' +
        state +
        "</span></li>"
      );
    })
    .join("");
}
function openForbes() {
  buildForbesModal();
  $("forbesModal").classList.add("show");
}
$("forbesBox").addEventListener("click", openForbes);
$("gearReset").addEventListener("click", () => { $("hellBtn").click(); });
$("forbesBox").addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    openForbes();
  }
});
$("forbesClose").addEventListener("click", () => $("forbesModal").classList.remove("show"));
$("forbesModal").addEventListener("click", (e: MouseEvent) => {
  if (e.target === $("forbesModal")) $("forbesModal").classList.remove("show");
});

// ---------- Retos mundanos de la pobreza (solo con menos de $1M acumulado) ----------
const MUNDANE = [
  { id: "enfermedad", icon: "🤒", kind: "choice" },
  { id: "prestamo", icon: "🏦", kind: "choice" },
  { id: "familiar", icon: "🧑‍🤝‍🧑", kind: "choice" },
  { id: "terremoto", icon: "🌋", kind: "auto" },
  { id: "luz", icon: "💡", kind: "auto" },
  { id: "impuestosBiz", icon: "🧾", kind: "auto" },
  { id: "sancionBiz", icon: "🚨", kind: "auto" },
  { id: "sueldoBiz", icon: "💼", kind: "auto" },
  { id: "extorsionBiz", icon: "🧢", kind: "choice" },
];
const WORKER_BILL_IDS = ["impuestosBiz", "sancionBiz", "sueldoBiz", "extorsionBiz"];
let currentMundaneAmt = 0;
let pendingReturns: Array<{ dueAt: number; amt: number }> = [];
let nextMundaneAt = Date.now() + 60000 + Math.random() * 60000;
let currentMundane: string | null = null;
function openMundane() {
  const pool = MUNDANE.filter(
    (m) =>
      !WORKER_BILL_IDS.includes(m.id) ||
      GENERATORS.some((g) => g.tab === "workers" && (S.owned[g.id] || 0) > 0),
  );
  const ev = pool[Math.floor(Math.random() * pool.length)];
  const loc = (t.mundane || {})[ev.id] || { title: ev.id, text: "", btn: "OK", choices: ["", ""] };
  let text = loc.text;
  if (ev.id === "terremoto") {
    const lost = Math.floor(S.money * 0.25);
    S.money -= lost;
    pileCoins.forEach((c) => c.remove());
    pileCoins.length = 0;
    text = tpl(text, { amt: fmt(lost) });
  }
  currentMundaneAmt = 0;
  if (ev.id === "enfermedad") currentMundaneAmt = Math.max(150, Math.floor(S.money * 0.25));
  if (ev.id === "prestamo") currentMundaneAmt = Math.max(200, Math.floor(S.money * 1.5));
  if (ev.id === "familiar") currentMundaneAmt = Math.max(250, Math.floor(S.money * 0.3));
  let bizName = "";
  if (WORKER_BILL_IDS.includes(ev.id)) {
    const ownedWorkers = GENERATORS.filter((g) => g.tab === "workers" && (S.owned[g.id] || 0) > 0);
    const bg = ownedWorkers[Math.floor(Math.random() * ownedWorkers.length)];
    bizName = genName(bg);
    const rate = genRate(bg);
    if (ev.id === "impuestosBiz") {
      currentMundaneAmt = Math.min(S.money, Math.min(S.money * 0.25, Math.max(10, rate * 45)));
      S.money -= currentMundaneAmt;
    }
    if (ev.id === "sancionBiz") {
      currentMundaneAmt = Math.floor(S.money * 0.12);
      S.money -= currentMundaneAmt;
    }
    if (ev.id === "sueldoBiz") {
      currentMundaneAmt = Math.min(S.money, Math.min(S.money * 0.2, Math.max(10, rate * 60)));
      S.money -= currentMundaneAmt;
    }
    if (ev.id === "extorsionBiz") {
      currentMundaneAmt = Math.min(S.money, Math.max(20, rate * 60));
    }
  }
  if (ev.id === "luz") {
    debuffUntil = Date.now() + 60000;
    debuffFactor = 0.5;
  }
  $("mundaneIcon").textContent = ev.icon;
  $("mundaneTitle").textContent = loc.title;
  $("mundaneText").innerHTML = tpl(text, {
    amt: currentMundaneAmt ? fmt(currentMundaneAmt) : "",
    biz: bizName,
  });
  const btnB = $("mundaneB") as HTMLElement;
  if (ev.kind === "choice") {
    currentMundane = ev.id;
    const mp = t.mundanePrev || {};
    const prevA =
      ev.id === "prestamo"
        ? mp.loanTake
        : ev.id === "enfermedad"
          ? mp.sickPay
          : ev.id === "extorsionBiz"
            ? ""
            : mp.familyTake;
    const prevB =
      ev.id === "prestamo"
        ? mp.loanRefuse
        : ev.id === "enfermedad"
          ? mp.sickWait
          : ev.id === "extorsionBiz"
            ? ""
            : mp.familyRefuse;
    $("mundaneA").innerHTML =
      tpl(loc.choices[0], { amt: fmt(currentMundaneAmt) }) +
      '<small class="effPrev">' +
      (prevA || "") +
      "</small>";
    btnB.style.display = "";
    btnB.innerHTML =
      tpl(loc.choices[1], { amt: fmt(currentMundaneAmt) }) +
      '<small class="effPrev">' +
      (prevB || "") +
      "</small>";
  } else {
    currentMundane = null;
    $("mundaneA").textContent = loc.btn || "OK";
    btnB.style.display = "none";
  }
  $("mundaneModal").classList.add("show");
  buzz([50, 30, 50]);
  save();
  render();
}
function chooseMundane(take: boolean) {
  if (currentMundane === "enfermedad") {
    if (take) {
      const paid = Math.min(S.money, currentMundaneAmt);
      S.money -= paid;
      S.karma = (S.karma || 0) + 1;
      toast(tpl(t.curedToast, { amt: fmt(paid) }));
    } else {
      sickDisabledUntil = Date.now() + 60000;
      toast(t.sickWaitToast);
    }
  } else if (currentMundane === "familiar") {
    if (take) {
      const amt = Math.min(S.money, currentMundaneAmt);
      S.money -= amt;
      pendingReturns.push({ dueAt: Date.now() + 90000, amt: Math.floor(amt * 1.5) });
      S.karma = (S.karma || 0) + 3;
      toast(tpl(t.familyLent, { amt: fmt(amt) }));
    } else {
      S.karma = (S.karma || 0) - 2;
      toast(t.familyRefused);
    }
  } else if (currentMundane === "extorsionBiz") {
    if (take) {
      const paid = Math.min(S.money, currentMundaneAmt);
      S.money -= paid;
      toast(tpl(t.bizPaidToast, { amt: fmt(paid) }));
    } else {
      debuffUntil = Date.now() + 120000;
      debuffFactor = 0.5;
      S.karma = (S.karma || 0) - 1;
      toast(t.bizRefusedToast);
    }
  } else if (currentMundane === "prestamo") {
    if (take) {
      const gain = Math.max(200, Math.floor(S.money * 1.5));
      S.money += gain;
      loanUntil = Date.now() + 120000;
      S.karma = (S.karma || 0) - 1;
      toast(tpl(t.loanTaken, { amt: fmt(gain) }));
    } else {
      S.karma = (S.karma || 0) + 1;
      toast(t.loanRefused);
    }
  }
  currentMundane = null;
  $("mundaneModal").classList.remove("show");
  save();
  render();
}
$("mundaneA").addEventListener("click", () => {
  if (currentMundane) chooseMundane(true);
  else {
    $("mundaneModal").classList.remove("show");
    render();
  }
});
$("mundaneB").addEventListener("click", () => chooseMundane(false));

// ---------- Beneficios de rico: cuando eres millonario, la plata tambien entra sola ----------
const BENEFITS = [
  { id: "exencion", icon: "🧾" },
  { id: "extorsionCobrada", icon: "🧢" },
  { id: "perdon", icon: "🕊️" },
  { id: "subsidio", icon: "🏛️" },
];
let nextBenefitAt = Date.now() + 120000 + Math.random() * 120000;
function openBenefit() {
  const b = BENEFITS[Math.floor(Math.random() * BENEFITS.length)];
  const loc = (t.benefits || {})[b.id] || { title: b.id, text: "", btn: "OK" };
  let amt = 0;
  if (b.id === "exencion") {
    amt = Math.max(Math.floor(effPerSec() * 120), Math.floor(S.money * 0.03));
    S.karma = (S.karma || 0) - 1;
  }
  if (b.id === "extorsionCobrada") {
    amt = Math.floor(S.money * 0.06) + Math.floor(effPerSec() * 30);
    S.karma = (S.karma || 0) - 2;
  }
  if (b.id === "perdon") {
    amt = Math.max(Math.floor(effPerSec() * 90), Math.floor(S.money * 0.08));
    S.karma = (S.karma || 0) - 1;
  }
  if (b.id === "subsidio") {
    amt = Math.floor(effPerSec() * 180);
  }
  S.money += amt;
  currentMundane = null;
  $("mundaneIcon").textContent = b.icon;
  $("mundaneTitle").textContent = loc.title;
  $("mundaneText").innerHTML = tpl(loc.text, { amt: fmt(amt) });
  $("mundaneA").textContent = loc.btn || "OK";
  ($("mundaneB") as HTMLElement).style.display = "none";
  $("mundaneModal").classList.add("show");
  buzz([30, 20, 30]);
  save();
  render();
}

// ---------- Escandalos aleatorios (perder dinero tambien es parte del juego) ----------
interface DilemmaChoice {
  moneyPct: number;
  karma: number;
  debuffSecs?: number;
  factor?: number;
  buffSecs?: number;
  buffFactor?: number;
}
interface DilemmaDef {
  id: string;
  icon: string;
  richOnly?: boolean;
  choices: [DilemmaChoice, DilemmaChoice];
}
const DILEMMAS: DilemmaDef[] = [
  {
    id: "tuit",
    icon: "🐦",
    choices: [
      { moneyPct: -0.05, karma: 2 },
      { moneyPct: 0.1, karma: -2 },
    ],
  },
  {
    id: "filtracion",
    icon: "🔓",
    choices: [
      { moneyPct: -0.08, karma: 3 },
      { moneyPct: 0.05, karma: -3 },
    ],
  },
  {
    id: "soborno",
    icon: "💼",
    choices: [
      { moneyPct: -0.03, karma: 2 },
      { moneyPct: 0.12, karma: -3, debuffSecs: 60, factor: 0.7 },
    ],
  },
  {
    id: "ia",
    icon: "🤖",
    choices: [
      { moneyPct: -0.1, karma: 3 },
      { moneyPct: 0.08, karma: -2 },
    ],
  },
  {
    id: "salarios",
    icon: "🧑‍🏭",
    choices: [
      { moneyPct: -0.12, karma: 3 },
      { moneyPct: 0.06, karma: -3 },
    ],
  },
  {
    id: "cohete",
    icon: "🌍",
    choices: [
      { moneyPct: -0.06, karma: 2 },
      { moneyPct: 0.1, karma: -2, debuffSecs: 90, factor: 0.7 },
    ],
  },
  {
    id: "partido",
    icon: "🐘",
    choices: [
      { moneyPct: 0, karma: -3, buffSecs: 300, buffFactor: 1.3 },
      { moneyPct: 0, karma: 1 },
    ],
  },
  {
    id: "mansion",
    icon: "🌴",
    choices: [
      { moneyPct: 0.15, karma: -4 },
      { moneyPct: -0.03, karma: 2 },
    ],
  },
  {
    id: "paraiso",
    icon: "🧾",
    choices: [
      { moneyPct: 0, karma: -3, buffSecs: 240, buffFactor: 1.25 },
      { moneyPct: -0.05, karma: 2 },
    ],
  },
  {
    id: "medios",
    icon: "🎙️",
    choices: [
      { moneyPct: -0.08, karma: -3, buffSecs: 300, buffFactor: 1.2 },
      { moneyPct: 0, karma: 2 },
    ],
  },
  {
    id: "sindicatos",
    icon: "🏭",
    choices: [
      { moneyPct: 0, karma: -4, buffSecs: 240, buffFactor: 1.3 },
      { moneyPct: -0.05, karma: 3 },
    ],
  },
  {
    id: "agua",
    icon: "💧",
    choices: [
      { moneyPct: 0.12, karma: -4 },
      { moneyPct: -0.03, karma: 2 },
    ],
  },
  {
    id: "presidencia",
    icon: "🏛️",
    richOnly: true,
    choices: [
      { moneyPct: -0.02, karma: 2 },
      { moneyPct: 0.08, karma: -4, buffSecs: 300, buffFactor: 1.25 },
    ],
  },
  {
    id: "museo",
    icon: "🗿",
    richOnly: true,
    choices: [
      { moneyPct: -0.1, karma: 3 },
      { moneyPct: 0.15, karma: -4, debuffSecs: 90, factor: 0.7 },
    ],
  },
  {
    id: "entrevista",
    icon: "🌴",
    richOnly: true,
    choices: [
      { moneyPct: -0.06, karma: 3 },
      { moneyPct: 0.12, karma: -4, buffSecs: 180, buffFactor: 1.2 },
    ],
  },
  {
    id: "luna",
    icon: "🌕",
    richOnly: true,
    choices: [
      { moneyPct: 0, karma: 1 },
      { moneyPct: -0.2, karma: -3, buffSecs: 300, buffFactor: 1.4 },
    ],
  },
  {
    id: "ceoNvidia",
    icon: "💻",
    choices: [
      { moneyPct: -0.08, karma: 2, buffSecs: 180, buffFactor: 1.25 },
      { moneyPct: 0.1, karma: -3 },
    ],
  },
  {
    id: "caidaBolsa",
    icon: "📉",
    choices: [
      { moneyPct: -0.12, karma: 1, buffSecs: 300, buffFactor: 1.35 },
      { moneyPct: 0.08, karma: -2 },
    ],
  },
  {
    id: "guerraOriente",
    icon: "🛢️",
    choices: [
      { moneyPct: -0.08, karma: 3 },
      { moneyPct: 0.14, karma: -5, debuffSecs: 120, factor: 0.8 },
    ],
  },
  {
    id: "leyIA",
    icon: "⚖️",
    choices: [
      { moneyPct: -0.06, karma: 2 },
      { moneyPct: 0.06, karma: -3, buffSecs: 180, buffFactor: 1.2 },
    ],
  },
  {
    id: "criptoColapso",
    icon: "🪙",
    choices: [
      { moneyPct: -0.15, karma: 4 },
      { moneyPct: 0.07, karma: -4 },
    ],
  },
  {
    id: "jetPrivado",
    icon: "✈️",
    choices: [
      { moneyPct: -0.05, karma: 2 },
      { moneyPct: 0.05, karma: -3, buffSecs: 180, buffFactor: 1.15 },
    ],
  },
  {
    id: "olaCalor",
    icon: "🌡️",
    choices: [
      { moneyPct: -0.07, karma: 3 },
      { moneyPct: 0.12, karma: -4, debuffSecs: 90, factor: 0.7 },
    ],
  },
  {
    id: "huelgaTech",
    icon: "🪧",
    choices: [
      { moneyPct: -0.08, karma: 3 },
      { moneyPct: 0.1, karma: -4, buffSecs: 240, buffFactor: 1.25 },
    ],
  },
  {
    id: "rivalChino",
    icon: "🚗",
    choices: [
      { moneyPct: -0.09, karma: 1, buffSecs: 240, buffFactor: 1.3 },
      { moneyPct: 0.06, karma: -3 },
    ],
  },
  {
    id: "memeViral",
    icon: "😂",
    choices: [
      { moneyPct: -0.03, karma: 2, buffSecs: 180, buffFactor: 1.2 },
      { moneyPct: 0.04, karma: -4 },
    ],
  },
  { id: "vigilancia", icon: "📡", choices: [{ moneyPct: 0, karma: 2 }, { moneyPct: -0.1, karma: -3, buffSecs: 300, buffFactor: 1.25 }] },
  { id: "mosquitos", icon: "🦟", choices: [{ moneyPct: -0.08, karma: 3 }, { moneyPct: 0.1, karma: -4, buffSecs: 180, buffFactor: 1.2 }] },
  { id: "petroleo", icon: "🛢️", choices: [{ moneyPct: 0, karma: 2 }, { moneyPct: 0.15, karma: -5, debuffSecs: 120, factor: 0.8 }] },
];
let nextDilemmaAt = Date.now() + 120000 + Math.random() * 120000;
let currentDilemma: DilemmaDef | null = null;
function effectiveChoice(rawEff: DilemmaChoice): DilemmaChoice {
  const rich = S.totalEarned >= FORBES_MIN;
  return rich && rawEff.karma > 0 ? { ...rawEff, karma: -1 } : rawEff;
}
function effPreview(rawEff: DilemmaChoice): string {
  const eff = effectiveChoice(rawEff);
  const parts: string[] = [];
  const delta = Math.floor(S.money * eff.moneyPct);
  if (delta !== 0) parts.push((delta > 0 ? "+" : "−") + fmt(Math.abs(delta)));
  if (eff.karma !== 0) parts.push("Karma " + (eff.karma > 0 ? "+" : "") + eff.karma);
  if (eff.debuffSecs) parts.push("×" + eff.factor + " · " + eff.debuffSecs + "s");
  if (eff.buffSecs) parts.push("×" + eff.buffFactor + " · " + eff.buffSecs + "s");
  return parts.join(" · ");
}
// ---------- Redencion: obras buenas que cuestan dinero y devuelven karma ----------
const REDEMPTIONS: Array<{
  id: string;
  icon: string;
  costPct: number;
  minCost: number;
  karma: number;
}> = redemptionsData as any;
function redeemCost(d: { costPct: number; minCost: number }): number {
  return Math.max(d.minCost, Math.floor(S.money * d.costPct));
}
function renderRedeemList() {
  const list = $("redeemList");
  list.innerHTML = REDEMPTIONS.map((d) => {
    const loc = (t.redemptions || {})[d.id] || { name: d.id, desc: "" };
    const cost = redeemCost(d);
    const done = S.redeemedIds.includes(d.id);
    const afford = S.money >= cost && !done;
    return (
      '<div class="redeemRow"><div class="rIco">' +
      d.icon +
      '</div><div class="rInfo"><div class="rName">' +
      loc.name +
      '</div><div class="rDesc">' +
      loc.desc +
      '<span class="rMeta">' +
      fmt(cost) +
      " · Karma +" +
      d.karma +
      '</span></div></div><button class="buy" data-redeem="' +
      d.id +
      '"' +
      (afford ? "" : " disabled") +
      ">" +
      (done ? t.redeemDone : t.redeemDo) +
      "</button></div>"
    );
  }).join("");
  list.querySelectorAll("button[data-redeem]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = REDEMPTIONS.find((x) => x.id === (btn as HTMLElement).dataset.redeem);
      if (!d) return;
      const cost = redeemCost(d);
      if (S.money < cost || S.redeemedIds.includes(d.id)) return;
      S.money -= cost;
      S.redeemedIds.push(d.id);
      S.karma = (S.karma || 0) + d.karma;
      const loc = (t.redemptions || {})[d.id] || { name: d.id };
      toast(tpl(t.redeemedToast, { name: loc.name, amt: fmt(cost), n: String(d.karma) }));
      buzz([30, 20, 30]);
      playCoin();
      save();
      render();
      renderRedeemList();
    });
  });
}
function openRedeem() {
  renderRedeemList();
  $("redeemModal").classList.add("show");
}
function openDilemma() {
  const pool = DILEMMAS.filter((x) => !x.richOnly || S.totalEarned >= 1000000);
  const d = pool[Math.floor(Math.random() * pool.length)];
  const loc = (t.dilemmas || []).find((x: any) => x.id === d.id) || {
    title: d.id,
    text: "",
    choices: ["", ""],
  };
  currentDilemma = d;
  $("dilemmaIcon").textContent = d.icon;
  $("dilemmaTitle").textContent = loc.title;
  $("dilemmaText").textContent = loc.text;
  $("dChoiceA").innerHTML =
    loc.choices[0] + '<small class="effPrev">' + effPreview(d.choices[0]) + "</small>";
  $("dChoiceB").innerHTML =
    loc.choices[1] + '<small class="effPrev">' + effPreview(d.choices[1]) + "</small>";
  $("dilemmaModal").classList.add("show");
}
function chooseDilemma(i: number) {
  if (!currentDilemma) return;
  const rich = S.totalEarned >= FORBES_MIN;
  const eff0 = currentDilemma.choices[i];
  const eff = effectiveChoice(eff0);
  const delta = Math.floor(S.money * eff.moneyPct);
  S.money = Math.max(0, S.money + delta);
  if (eff.debuffSecs) {
    debuffUntil = Date.now() + eff.debuffSecs * 1000;
    debuffFactor = eff.factor || 0.7;
  }
  if (eff.buffSecs) {
    buffUntil = Date.now() + eff.buffSecs * 1000;
    buffFactor = eff.buffFactor || 1.3;
  }
  S.karma = (S.karma || 0) + eff.karma;
  const verdict = eff0.karma > 0 ? (rich ? t.verdictGrey : t.verdictGood) : t.verdictBad;
  const amtPart = delta !== 0 ? " (" + (delta > 0 ? "+" : "") + fmt(delta) + ")" : "";
  toast(verdict + amtPart + " Karma " + (eff.karma > 0 ? "+" : "") + eff.karma);
  buzz(eff.karma > 0 ? [30, 20, 30] : [70, 40, 70]);
  $("dilemmaModal").classList.remove("show");
  currentDilemma = null;
  save();
  render();
}
$("dChoiceA").addEventListener("click", () => chooseDilemma(0));
$("dChoiceB").addEventListener("click", () => chooseDilemma(1));

// ---------- Postgame: solo eventos negativos (caer para tener que volver a subir) ----------
interface PostChoice {
  moneyPct: number;
  karma: number;
  debuffSecs?: number;
  factor?: number;
  destroyPct?: number;
  sickBlockSecs?: number;
}
const POST_EVENTS: Array<{ id: string; icon: string; choices: [PostChoice, PostChoice] }> = [
  {
    id: "demanda",
    icon: "⚖️",
    choices: [
      { moneyPct: -0.15, karma: -2 },
      { moneyPct: -0.05, karma: -1, debuffSecs: 120, factor: 0.6 },
    ],
  },
  {
    id: "guerraPrecios",
    icon: "📉",
    choices: [
      { moneyPct: -0.2, karma: -1 },
      { moneyPct: 0, karma: -2, debuffSecs: 180, factor: 0.5 },
    ],
  },
  {
    id: "escandaloGlobal",
    icon: "📰",
    choices: [
      { moneyPct: 0, karma: -3, debuffSecs: 90, factor: 0.7 },
      { moneyPct: -0.1, karma: -6 },
    ],
  },
  {
    id: "desastreCohete",
    icon: "🚀",
    choices: [
      { moneyPct: -0.25, karma: -2 },
      { moneyPct: 0, karma: -3, destroyPct: 0.1 },
    ],
  },
  {
    id: "odioViral",
    icon: "🔥",
    choices: [
      { moneyPct: -0.18, karma: -1 },
      { moneyPct: 0, karma: -4, debuffSecs: 240, factor: 0.5 },
    ],
  },
  {
    id: "enfermedadGrave",
    icon: "🏥",
    choices: [
      { moneyPct: -0.2, karma: -1 },
      { moneyPct: 0, karma: -2, sickBlockSecs: 120 },
    ],
  },
  {
    id: "divorcio",
    icon: "💔",
    choices: [
      { moneyPct: -0.5, karma: -3 },
      { moneyPct: -0.25, karma: -2, debuffSecs: 240, factor: 0.7 },
    ],
  },
  {
    id: "archivos",
    icon: "🗂️",
    choices: [
      { moneyPct: -0.3, karma: -5 },
      { moneyPct: 0, karma: -4, debuffSecs: 300, factor: 0.5 },
    ],
  },
  {
    id: "secuestro",
    icon: "🦹",
    choices: [
      { moneyPct: -0.2, karma: -1 },
      { moneyPct: 0, karma: -2, debuffSecs: 180, factor: 0.6 },
    ],
  },
  {
    id: "rumorMuerte",
    icon: "⚰️",
    choices: [
      { moneyPct: -0.15, karma: -2 },
      { moneyPct: 0, karma: -3, debuffSecs: 240, factor: 0.5 },
    ],
  },
  {
    id: "embargo",
    icon: "🔒",
    choices: [
      { moneyPct: -0.35, karma: -2 },
      { moneyPct: 0, karma: -3, debuffSecs: 300, factor: 0.4 },
    ],
  },
];
let nextPostAt = Date.now() + 90000 + Math.random() * 60000;
let currentPost: (typeof POST_EVENTS)[number] | null = null;
function postPreview(c: PostChoice): string {
  const parts: string[] = [];
  const delta = Math.floor(S.money * c.moneyPct);
  if (delta !== 0) parts.push((delta > 0 ? "+" : "−") + fmt(Math.abs(delta)));
  if (c.karma !== 0) parts.push("Karma " + c.karma);
  if (c.debuffSecs) parts.push("×" + c.factor + " · " + c.debuffSecs + "s");
  if (c.destroyPct) parts.push("−" + Math.round(c.destroyPct * 100) + "% " + t.postUnits);
  if (c.sickBlockSecs) parts.push("🔒 " + c.sickBlockSecs + "s");
  return parts.join(" · ");
}
function openPostEvent() {
  const ev = POST_EVENTS[Math.floor(Math.random() * POST_EVENTS.length)];
  const loc = (t.postEvents || []).find((x: any) => x.id === ev.id) || {
    title: ev.id,
    text: "",
    choices: ["", ""],
  };
  currentPost = ev;
  $("postIcon").textContent = ev.icon;
  $("postTitle").textContent = loc.title;
  $("postText").textContent = loc.text;
  $("postA").innerHTML =
    loc.choices[0] + '<small class="effPrev">' + postPreview(ev.choices[0]) + "</small>";
  $("postB").innerHTML =
    loc.choices[1] + '<small class="effPrev">' + postPreview(ev.choices[1]) + "</small>";
  $("postModal").classList.add("show");
  buzz([60, 30, 60]);
}
function applyPost(i: number) {
  if (!currentPost) return;
  const eff = currentPost.choices[i];
  const delta = Math.floor(S.money * eff.moneyPct);
  S.money = Math.max(0, S.money + delta);
  if (eff.debuffSecs) {
    debuffUntil = Date.now() + eff.debuffSecs * 1000;
    debuffFactor = eff.factor || 0.5;
  }
  if (eff.sickBlockSecs) sickDisabledUntil = Date.now() + eff.sickBlockSecs * 1000;
  if (eff.destroyPct) {
    const cand = GENERATORS.filter((g) => (S.owned[g.id] || 0) > 0);
    if (cand.length) {
      const g = cand[Math.floor(Math.random() * cand.length)];
      const lost = Math.max(1, Math.floor((S.owned[g.id] || 0) * eff.destroyPct));
      S.owned[g.id] = Math.max(0, (S.owned[g.id] || 0) - lost);
      invalidateEcon();
    }
  }
  S.karma = (S.karma || 0) + eff.karma;
  const amtPart = delta !== 0 ? " (" + (delta > 0 ? "+" : "−") + fmt(Math.abs(delta)) + ")" : "";
  toast(t.verdictBad + amtPart + " Karma " + eff.karma);
  $("postModal").classList.remove("show");
  currentPost = null;
  save();
  render();
}
$("postA").addEventListener("click", () => applyPost(0));
$("postB").addEventListener("click", () => applyPost(1));

// ---------- Pacto con el diablo (evento aleatorio) ----------
let nextPactAt = Date.now() + 300000 + Math.random() * 180000;
function openPact() {
  $("pactTitle").textContent = t.pactTitle;
  $("pactText").innerHTML = tpl(t.pactText, { sec: "60" });
  $("pactYes").textContent = t.pactAccept;
  $("pactNo").textContent = t.pactDecline;
  $("pactModal").classList.add("show");
}
$("pactYes").addEventListener("click", () => {
  pactUntil = Date.now() + 60000;
  fireUntil = Date.now() + 4000;
  pileCoins.forEach((c) => c.remove());
  pileCoins.length = 0;
  buzz([60, 40, 60]);
  playEvilLaugh();
  $("pactModal").classList.remove("show");
  toast(tpl(t.pactAcceptToast, { sec: "60" }));
  nextPactAt = Date.now() + 600000 + Math.random() * 600000;
  render();
});
$("pactNo").addEventListener("click", () => {
  $("pactModal").classList.remove("show");
  buzz(10);
  nextPactAt = Date.now() + 600000 + Math.random() * 600000;
});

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
  $("lblElapsed").textContent = t.elapsedLbl;
  $("hallTitle").textContent = t.hallTitle;
  $("hallNote").textContent = t.hallNote;
  renderHall();
  $("coinLbl").textContent = uiStage() === "napkin" ? t.clickWork : t.clickHere;
  ($("coin") as HTMLButtonElement).setAttribute("aria-label", t.clickAria);
  ($("miniCoin") as HTMLButtonElement).setAttribute("aria-label", t.clickAria);
  $("tagline").textContent = t.tagline;
  $("shopTitle").textContent = t.shopTitle;
  $("shopSub").textContent = t.shopSub;
  $("upgTitle").textContent = t.clickUpgradesTitle;
  $("upgSub").textContent = t.clickUpgradesSub;
  $("footerTxt").textContent = t.footer;
  $("hellBtn").textContent = t.resetBtn;
  $("gearReset").textContent = t.resetBtn;
  $("statsPill").textContent = "📊";
  $("hatePill").textContent = "🔥";
  $("offlineTitle").textContent = t.offlineTitle;
  $("offlineOk").textContent = t.offlineOk;
  $("hellTitle").textContent = t.hellTitle;
  $("hellBody").innerHTML = t.hellBody;
  $("hellStay").textContent = t.hellStay;
  $("hellReset").textContent = t.hellReset;
  $("trayLbl").textContent = t.trayTiers[trayTierIdx()];
  $("forbesTitle").textContent = tpl(t.forbesTitle, { year: FORBES_YEAR });
  $("forbesModalTitle").textContent = tpl(t.forbesTitle, { year: FORBES_YEAR });
  $("forbesClose").textContent = t.forbesClose;
  $("lblKarma").textContent = t.karmaLbl;
  $("evilLbl").textContent = t.evilLbl;
  $("endStatsTitle").textContent = t.endStatsTitle;
  $("introTitle").textContent = t.introTitle;
  $("introText").textContent = t.introText;
  $("introBtn").textContent = t.introBtn;
  $("introImg").setAttribute("alt", t.introAlt);
  $("introHelp").setAttribute("aria-label", t.introHelpAria);
  $("introList").innerHTML = (t.introPoints || [])
    .map((p: string) => "<li>" + p + "</li>")
    .join("");
  $("redeemBtn").textContent = t.redeemBtn;
  $("redeemTitle").textContent = t.redeemTitle;
  $("redeemText").textContent = t.redeemText;
  $("redeemClose").textContent = t.redeemClose;
  $("chopLbl").textContent = t.chopBtn;
  $("hateLbl").textContent = t.hateLbl;
  $("evilLadderTitle").textContent = t.evilLadderTitle;
  $("ladderHide").textContent = t.ladderHide;
  $("ladderShow").textContent = t.ladderShow;
  $("menuLadder").textContent = t.menuLadder;
  $("menuRedeem").textContent = t.menuRedeem;
  $("menuUpgrades").textContent = t.menuUpgrades;
  $("tab-workers").innerHTML = '<span class="tic">👷</span>' + t.tabWorkers;
  $("tab-millionaires").innerHTML = '<span class="tic">💼</span>' + t.tabMillionaires;
  $("tab-mega").innerHTML = '<span class="tic">👑</span>' + t.tabMega;
  TAB_IDS.forEach((id) => {
    const b = $("tab-" + id);
    b.classList.toggle("active", id === activeTab);
    b.setAttribute("aria-selected", String(id === activeTab));
  });
  ladderSig = "";
  renderLadder(evilBucket(evilScore()));
  const tickItems = (t.ticker || [])
    .map((h: string) => '<span class="tickItem">' + h + '</span><span class="tickSep">✦</span>')
    .join("");
  $("tickerTrack").innerHTML = tickItems + tickItems;
  $("claimTitle").textContent = t.claimTitle;
  $("claimText").innerHTML = t.claimText;
  $("claimBtn").textContent = t.claimBtn;
  ($("claimEmail") as HTMLInputElement).placeholder = t.claimEmailPh;
  refreshClaimUI();
  ($("langEs") as HTMLElement).classList.toggle("active", lang === "es");
  ($("langEn") as HTMLElement).classList.toggle("active", lang === "en");
  renderSoundBtn();
}
async function setLanguage(next: Lang) {
  if (!(await loadLocale(next))) next = "es";
  lang = next;
  L = LOCALES[lang];
  t = L.ui;
  textCache.clear();
  invalidateEcon();
  renderedPct = "force";
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch (e) {}
  applyStaticTexts();
  buildShop();
  buildUpgrades();
  render();
}
$("langEs").addEventListener("click", () => {
  void setLanguage("es");
});
$("langEn").addEventListener("click", () => {
  void setLanguage("en");
});

$("ladderHide").addEventListener("click", () => {
  ladderHidden = true;
  try {
    localStorage.setItem("maldito-elon-ladder", "off");
  } catch (e) {}
  renderLadder(evilBucket(evilScore()));
});
$("evilLadder").addEventListener("toggle", (ev: Event) => {
  const det = ev.target as HTMLDetailsElement;
  if (det.open) {
    const cur = $("evilLadderList").querySelector(".lRow.cur") as HTMLElement | null;
    if (cur) cur.scrollIntoView({ block: "nearest" });
  }
});
$("redeemBtn").addEventListener("click", openRedeem);
$("redeemClose").addEventListener("click", () => $("redeemModal").classList.remove("show"));
$("redeemModal").addEventListener("click", (e: MouseEvent) => {
  if (e.target === $("redeemModal")) $("redeemModal").classList.remove("show");
});
$("menuLadder").addEventListener("click", () => {
  const det = $("evilLadder") as HTMLDetailsElement;
  det.open = true;
  $("ladderZone").scrollIntoView({ behavior: REDUCED_MOTION ? "auto" : "smooth", block: "start" });
});
$("menuRedeem").addEventListener("click", openRedeem);
$("menuUpgrades").addEventListener("click", () => {
  $("upgrades").scrollIntoView({ behavior: REDUCED_MOTION ? "auto" : "smooth", block: "start" });
});
$("ladderShow").addEventListener("click", () => {
  ladderHidden = false;
  try {
    localStorage.setItem("maldito-elon-ladder", "on");
  } catch (e) {}
  renderLadder(evilBucket(evilScore()));
});
$("hellStay").addEventListener("click", () => {
  $("hell").classList.remove("show");
  nextPostAt = Date.now() + 60000 + Math.random() * 60000;
  toast(t.hellStayToast);
  render();
});
$("hellReset").addEventListener("click", doReset);
$("gearBtn").addEventListener("click", () => { const r = $("gearReset"); r.hidden = !r.hidden; });
$("statsPill").addEventListener("click", () => { const b = $("statsBox"); b.hidden = !b.hidden; $("statsPill").setAttribute("aria-expanded", String(!b.hidden)); });
$("evilPill").addEventListener("click", () => { const b = $("evilBox"); b.hidden = !b.hidden; const h = $("hateBox"); h.hidden = b.hidden; $("evilPill").setAttribute("aria-expanded", String(!b.hidden)); });
$("hatePill").addEventListener("click", () => { const b = $("hateBox"); b.hidden = !b.hidden; });
$("hellBtn").addEventListener("click", () => {
  if (confirm(t.resetConfirm)) doReset();
});
function doReset() {
  S = fresh();
  save();
  syncMilestonePointer();
  syncForbesPtr();
  forbesSig = "__reset__";
  invalidateEcon();
  textCache.clear();
  renderedPct = "force";
  frenzyUntil = 0;
  pactUntil = 0;
  chopUntil = 0;
  chopDurMs = CHOP_COOLDOWN_MS;
  chopTimes = [];
  Object.keys(buildInfo).forEach((k) => delete buildInfo[k]);
  debuffUntil = 0;
  debuffFactor = 1;
  sickUntil = 0;
  loanUntil = 0;
  sickDisabledUntil = 0;
  buffUntil = 0;
  fireUntil = 0;
  pendingReturns.length = 0;
  currentMundaneAmt = 0;
  goldenActive = false;
  nextMundaneAt = Date.now() + 60000 + Math.random() * 60000;
  currentMundane = null;
  nextBenefitAt = Date.now() + 120000 + Math.random() * 120000;
  nextPostAt = Date.now() + 90000 + Math.random() * 60000;
  currentPost = null;
  lastCountedAt = 0;
  samePosStreak = 0;
  clickIntervals.length = 0;
  lastClickX = -9999;
  lastClickY = -9999;
  pressMap.clear();
  nextGoldenClick = 40 + Math.floor(Math.random() * 80);
  lastTrayTier = -1;
  unlockedSeen.clear();
  unlocksPrimed = false;
  lastClickAt = Date.now();
  lastStage = null;
  lastHateWhole = 0;
  pileCoins.forEach((c) => c.remove());
  pileCoins.length = 0;
  [
    "offlineModal",
    "hell",
    "forbesModal",
    "pactModal",
    "dilemmaModal",
    "mundaneModal",
    "redeemModal",
    "postModal",
  ].forEach((id) => $(id).classList.remove("show"));
  buildShop();
  buildUpgrades();
  render();
  renderHall();
  refreshClaimUI();
  toast(t.resetToast);
}

if (lang === "en" && !(await loadLocale("en"))) {
  lang = "es";
  L = LOCALES.es;
  t = L.ui;
}
if (window.innerWidth > 820) ($("upgradesBox") as HTMLDetailsElement).open = true;
applyStaticTexts();
buildShop();
buildUpgrades();
load();
rebuildPileFromProgress();
render();
refreshClaimUI();
$("introBtn").addEventListener("click", () => {
  $("introModal").classList.remove("show");
  try {
    localStorage.setItem(INTRO_KEY, "1");
  } catch (e) {}
});
$("introHelp").addEventListener("click", () => $("introModal").classList.add("show"));
try {
  if (!localStorage.getItem(INTRO_KEY)) $("introModal").classList.add("show");
} catch (e) {}
void fetchGlobalHall().then(() => renderHall());
// Loop único de 250 ms: devenga por delta real de tiempo y render() solo
// escribe al DOM si el valor cambió. Cero trabajo en reposo si no hay ingreso.
let lastTick = Date.now();
let lastSave = Date.now();
let lastSecRendered = -1;
setInterval(() => {
  const now = Date.now();
  const dt = Math.max(0, Math.min(OFFLINE_CAP_SEC, (now - lastTick) / 1000));
  lastTick = now;
  if (S.botScore > 0 && !S.runInvalid) S.botScore = Math.max(0, S.botScore - dt * 3);
  for (let i = pendingReturns.length - 1; i >= 0; i--) {
    if (now >= pendingReturns[i].dueAt) {
      const rr = pendingReturns.splice(i, 1)[0];
      S.money += rr.amt;
      toast(tpl(t.familyRepay, { amt: fmt(rr.amt) }));
      buzz([30, 20, 30]);
    }
  }
  const r = effPerSec();
  const sec = Math.floor(now / 1000);
  if (r > 0 && dt > 0) {
    earn(r * dt);
    render();
  }
  checkAchievements();
  if (now >= nextPactAt) {
    if (
      document.hidden ||
      now < pactUntil ||
      $("pactModal").classList.contains("show") ||
      $("hell").classList.contains("show")
    )
      nextPactAt = now + 30000;
    else {
      nextPactAt = now + 600000 + Math.random() * 600000;
      openPact();
    }
  }
  if (now >= nextDilemmaAt) {
    const anyModal = [
      "dilemmaModal",
      "pactModal",
      "hell",
      "forbesModal",
      "offlineModal",
      "mundaneModal",
      "postModal",
    ].some((id) => $(id).classList.contains("show"));
    if (document.hidden || anyModal) nextDilemmaAt = now + 30000;
    else {
      nextDilemmaAt = now + 240000 + Math.random() * 240000;
      openDilemma();
    }
  }
  if (S.hellSeen && S.totalEarned >= ELON_GOAL && now >= nextPostAt) {
    const anyModal3 = [
      "postModal",
      "dilemmaModal",
      "pactModal",
      "hell",
      "forbesModal",
      "offlineModal",
      "mundaneModal",
    ].some((id) => $(id).classList.contains("show"));
    if (document.hidden || anyModal3) nextPostAt = now + 30000;
    else {
      nextPostAt = now + 90000 + Math.random() * 150000;
      openPostEvent();
    }
  }
  if (S.totalEarned >= 1000000 && now >= nextBenefitAt) {
    const anyModalB = ["mundaneModal", "dilemmaModal", "pactModal", "hell", "forbesModal", "offlineModal", "postModal"].some((id) =>
      $(id).classList.contains("show"),
    );
    if (document.hidden || anyModalB) nextBenefitAt = now + 30000;
    else {
      nextBenefitAt = now + 120000 + Math.random() * 180000;
      openBenefit();
    }
  }
  if (now >= nextMundaneAt) {
    const anyModal2 = [
      "mundaneModal",
      "dilemmaModal",
      "pactModal",
      "hell",
      "forbesModal",
      "offlineModal",
      "postModal",
    ].some((id) => $(id).classList.contains("show"));
    if (S.totalEarned >= 1000000) {
      nextMundaneAt = now + 60000;
    } else if (document.hidden || anyModal2) {
      nextMundaneAt = now + 30000;
    } else {
      nextMundaneAt = now + 90000 + Math.random() * 90000;
      openMundane();
    }
  } else if (sec !== lastSecRendered) render(); // mantiene el cronometro visible sin ingreso
  lastSecRendered = sec;
  if (now - lastSave >= 5000) {
    lastSave = now;
    save();
  }
}, 250);

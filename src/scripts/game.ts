// @ts-nocheck
import generatorsData from "../data/generators.json";
import upgradesData from "../data/click-upgrades.json";
import config from "../data/config.json";

const ELON_GOAL: number = config.elonGoal;
const SAVE_KEY = "maldito-elon-save-v1";
const OFFLINE_CAP_SEC: number = config.offlineCapHours * 3600;
const COST_GROWTH: number = config.costGrowth;

interface GeneratorDef { id: string; icon: string; name: string; baseCost: number; baseRate: number; }
interface UpgradeDef { id: string; name: string; desc: string; cost: number; mult: number; }

// Para agregar un upgrade/negocio nuevo: SOLO agrega una entrada en
// src/data/generators.json o src/data/click-upgrades.json. Cero código.
const GENERATORS = generatorsData as GeneratorDef[];
const CLICK_UPGRADES = upgradesData as UpgradeDef[];

const MILESTONES: Array<[number, string]> = [
  [1000000, "💰 Millonario. Elon ya empezó a mirar feo."],
  [10000000, "🚗 Primeros $10 M. Hora de comprar un carro ridículo."],
  [100000000, "🏦 $100 M. Ya tienes más que varios países pequeños."],
  [1000000000, "🤑 ¡Mil millones! Bienvenido al club que nadie quiere."],
  [10000000000, "📱 $10 mil millones. Dueño de medio internet."],
  [100000000000, "👀 $100 mil millones. Elon Musk está sudando."],
  [500000000000, "🔥 $500 mil millones. El diablo ya está afilando las uñas…"],
  [900000000000, "😈 $900 mil millones. Falta poco. Él ya viene bajando…"],
];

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
  const t = document.getElementById("toast")!;
  t.textContent = msg; t.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3400);
}

function fmt(n: number): string {
  if (n < 1000) return "$" + n.toLocaleString("es-CO", { maximumFractionDigits: n % 1 ? 1 : 0 });
  const units: Array<[number, string, string]> = [
    [1e12, " billón", " billones"],
    [1e9, " mil millones", " mil millones"],
    [1e6, " millón", " millones"],
    [1e3, " mil", " mil"],
  ];
  for (const [v, sing, plur] of units) {
    if (n >= v) {
      const x = n / v;
      const num = x >= 100 ? Math.round(x).toLocaleString("es-CO") : x.toLocaleString("es-CO", { maximumFractionDigits: 2 });
      return "$" + num + (x === 1 ? sing : plur);
    }
  }
  return "$" + Math.round(n);
}
function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + " s";
  if (s < 3600) return Math.floor(s / 60) + " min";
  return Math.floor(s / 3600) + " h";
}

function genCost(g: GeneratorDef): number { return Math.ceil(g.baseCost * Math.pow(COST_GROWTH, S.owned[g.id] || 0)); }
function genRate(g: GeneratorDef): number {
  const n = S.owned[g.id] || 0;
  return g.baseRate * n * Math.pow(2, Math.floor(n / 10)); // x2 cada 10 unidades
}
function perSec(): number { return GENERATORS.reduce((a, g) => a + genRate(g), 0); }

const $ = (id: string) => document.getElementById(id)!;
const shopEl = $("shop"), upgEl = $("upgrades");

function buildShop() {
  shopEl.innerHTML = GENERATORS.map((g) =>
    '<div class="item">' +
      '<div class="ico">' + g.icon + '</div>' +
      '<div class="info"><div class="name">' + g.name + '</div>' +
        '<div class="rate" id="rate-' + g.id + '"></div></div>' +
      '<div class="owned" id="own-' + g.id + '">0</div>' +
      '<button class="buy" id="buy-' + g.id + '"></button>' +
    '</div>').join("");
  GENERATORS.forEach((g) => $("buy-" + g.id).addEventListener("click", () => buyGen(g)));
}
function buildUpgrades() {
  upgEl.innerHTML = CLICK_UPGRADES.map((u) =>
    '<div class="upg" id="upg-' + u.id + '">' +
      '<div><div style="font-weight:700">' + u.name + '</div><div class="rate">' + u.desc + '</div></div>' +
      '<button class="buy" id="buyu-' + u.id + '"></button>' +
    '</div>').join("");
  CLICK_UPGRADES.forEach((u) => $("buyu-" + u.id).addEventListener("click", () => buyUpgrade(u)));
}

function render() {
  $("balance").textContent = fmt(Math.floor(S.money));
  $("perClick").textContent = fmt(S.clickPower) + " / clic";
  $("perSec").textContent = fmt(perSec()) + " / s";
  $("clicks").textContent = S.clicks.toLocaleString("es-CO");
  const pct = Math.min(100, S.totalEarned / ELON_GOAL * 100);
  ($("bar") as HTMLElement).style.width = pct + "%";
  $("barLbl").innerHTML = "Vas en <b>" + pct.toFixed(2) + "%</b> hacia la fortuna de Elon (" + fmt(ELON_GOAL) + ")";
  GENERATORS.forEach((g) => {
    const cost = genCost(g), own = S.owned[g.id] || 0;
    $("own-" + g.id).textContent = String(own);
    $("rate-" + g.id).textContent = own > 0
      ? fmt(genRate(g)) + " / s en total · cuesta " + fmt(cost)
      : fmt(g.baseRate) + " / s cada uno · cuesta " + fmt(cost);
    const b = $("buy-" + g.id) as HTMLButtonElement; b.disabled = S.money < cost; b.textContent = "Comprar · " + fmt(cost);
  });
  CLICK_UPGRADES.forEach((u) => {
    const b = $("buyu-" + u.id) as HTMLButtonElement, row = $("upg-" + u.id) as HTMLElement;
    if (S.upgrades[u.id]) { b.disabled = true; b.textContent = "✓ Comprado"; row.style.opacity = ".55"; }
    else { b.disabled = S.money < u.cost; b.textContent = "Comprar · " + fmt(u.cost); }
  });
}

function earn(amount: number) {
  S.money += amount; S.totalEarned += amount;
  for (const m of MILESTONES) {
    if (S.totalEarned >= m[0] && !S.milestonesSeen.includes(m[0])) { S.milestonesSeen.push(m[0]); toast(m[1]); }
  }
  if (S.totalEarned >= ELON_GOAL && !S.hellSeen) {
    S.hellSeen = true; save();
    $("hellTxt").innerHTML = "Acumulaste <b>" + fmt(S.totalEarned) + "</b> en <b>" + fmtTime(Date.now() - S.startedAt) + "</b> con <b>" + S.clicks.toLocaleString("es-CO") + "</b> clics. Tanto como el hombre más rico del planeta.";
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
      const t = t0 + i * 0.07;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(audioCtx!.destination);
      o.start(t); o.stop(t + 0.25);
    });
  } catch (e) {}
}
function renderSoundBtn() { $("soundBtn").textContent = soundOn ? "🔊" : "🔇"; }
$("soundBtn").addEventListener("click", () => {
  soundOn = !soundOn;
  try { localStorage.setItem("maldito-elon-sound", soundOn ? "on" : "off"); } catch (e) {}
  renderSoundBtn(); if (soundOn) playCoin();
});
renderSoundBtn();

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
  if (n % 10 === 0) toast("⭐ " + g.name + " x" + n + ": ¡producción ×2 automática!");
  render(); save();
}
function buyUpgrade(u: UpgradeDef) {
  if (S.upgrades[u.id] || S.money < u.cost) return;
  S.money -= u.cost; S.upgrades[u.id] = true; S.clickPower *= u.mult;
  toast("👆 " + u.name + ": tu clic ahora vale " + fmt(S.clickPower));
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
      $("offlineTxt").innerHTML = "Estuviste fuera <b>" + fmtTime(elapsedSec * 1000) + "</b> y tus negocios ganaron <b>" + fmt(gained) + "</b> (" + fmt(rate) + "/s, como si hubieras estado jugando).";
      $("offlineModal").classList.add("show");
    }
  } catch (e) { S = fresh(); }
}
$("offlineOk").addEventListener("click", () => { $("offlineModal").classList.remove("show"); render(); save(); });
addEventListener("beforeunload", save);
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });

$("hellStay").addEventListener("click", () => { $("hell").classList.remove("show"); toast("😈 Bienvenido al infierno. Aquí el dinero también rinde."); render(); });
$("hellReset").addEventListener("click", doReset);
$("hellBtn").addEventListener("click", () => {
  if (confirm("¿Reiniciar todo y volver a ser pobre? Se borra tu partida.")) doReset();
});
function doReset() {
  S = fresh(); save();
  ["offlineModal", "hell"].forEach((id) => $(id).classList.remove("show"));
  buildShop(); buildUpgrades(); render();
  toast("Nueva vida. $0 pesitos. A darle.");
}

$("goalLbl").textContent = fmt(ELON_GOAL);
buildShop(); buildUpgrades(); load(); render();
setInterval(() => { const r = perSec(); if (r > 0) earn(r / 10); }, 100);
setInterval(() => { render(); }, 1000);
setInterval(save, 5000);
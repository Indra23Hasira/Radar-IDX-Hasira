// Jam siklus ekonomi AS (Goldilocks / Overheating / Recession / Stagflation) dari data FRED.
//
// Dipanggil macro-update.js → field `cycle` di data/macro.json. SATU sumber untuk dua aplikasi:
//   - Radar IDX : dashboard.html, kartu di tab Hold
//   - Radar US  : index.html, tab Siklus (membaca data/macro.json repo ini lewat GitHub Pages)
//
// Cara hitung: arah pertumbuhan & inflasi dibandingkan 3, 6, dan 12 bulan lalu.
//   Pertumbuhan: (a) gabungan produksi industri + lapangan kerja + pendapatan riil, (b) CFNAI rata-rata 3 bulan
//   Inflasi    : (a) CPI umum, (b) CPI inti (tanpa makanan & energi)
//   → 6 ukuran per sumbu, 2 × 2 × 3 = 12 cara menentukan fase. Fase = suara terbanyak.
//
// PENTING: INFORMASI saja, tidak ikut skor atau aturan entry. Uji 30 Des 2026: pindah aset
// mengikuti fase KALAH dari pegang saham AS terus (data rilis telat ±1 bulan). Catatan lengkap
// ada di project: claude/uji-siklus-ekonomi-des2026.md
import { fetchFred } from "./macro.js";

const START = "1970-01-01";
const NORM_FROM = "1992-01"; // skala posisi titik di peta dihitung sejak bulan ini
const WINDOWS = [3, 6, 12];
const SERIES = { cpi: "CPIAUCSL", core: "CPILFESL", indpro: "INDPRO", payems: "PAYEMS", income: "W875RX1", cfnai: "CFNAI" };
const PHASES = ["goldilocks", "overheating", "recession", "stagflation"];

const phaseOf = (g, i) => (g > 0 ? (i > 0 ? "overheating" : "goldilocks") : i > 0 ? "stagflation" : "recession");
const r2 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

function monthRange(from, to) {
  const out = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

// Seri bulanan → array sejajar `months`. Bolong ≤2 bulan di tengah (mis. CPI Okt 2025 yang
// tidak pernah terbit karena shutdown) diisi garis lurus; bolong di ujung dibiarkan kosong.
function align(series, months) {
  const map = new Map(series.map(o => [o.date.slice(0, 7), o.value]));
  const a = months.map(m => (map.has(m) ? map.get(m) : null));
  for (let i = 1; i < a.length; i++) {
    if (a[i] != null || a[i - 1] == null) continue;
    let j = i;
    while (j < a.length && a[j] == null) j++;
    if (j < a.length && j - i <= 2) {
      const from = a[i - 1], step = (a[j] - from) / (j - i + 1);
      for (let k = i; k < j; k++) a[k] = from + step * (k - i + 1);
    }
    i = j;
  }
  return a;
}

const yoy = a => a.map((v, i) => (v != null && i >= 12 && a[i - 12] != null ? (v / a[i - 12] - 1) * 100 : null));
const diff = (a, k) => a.map((v, i) => (v != null && i >= k && a[i - k] != null ? v - a[i - k] : null));

// z-score terhadap riwayat sampai bulan itu saja (min 60 bulan), supaya tidak mengintip masa depan
function expandingZ(a) {
  let n = 0, mean = 0, m2 = 0;
  return a.map(v => {
    if (v == null) return null;
    n++;
    const d = v - mean;
    mean += d / n;
    m2 += d * (v - mean);
    return n >= 60 ? (v - mean) / Math.sqrt(m2 / (n - 1)) : null;
  });
}

const allOf = (...arrs) => arrs[0].map((_, i) => (arrs.every(a => a[i] != null) ? arrs.reduce((s, a) => s + a[i], 0) / arrs.length : null));
const roll3 = a => a.map((_, i) => (i >= 2 && a[i] != null && a[i - 1] != null && a[i - 2] != null ? (a[i] + a[i - 1] + a[i - 2]) / 3 : null));

// Hitung fase tiap bulan dari data mentah (dipisah dari pengambilan data supaya bisa diuji)
export function buildCycle(raw) {
  const lastMonth = Object.values(raw).map(s => s[s.length - 1].date.slice(0, 7)).sort().pop();
  const months = monthRange(START.slice(0, 7), lastMonth);
  const lv = Object.fromEntries(Object.entries(raw).map(([k, s]) => [k, align(s, months)]));

  const y = { cpi: yoy(lv.cpi), core: yoy(lv.core), indpro: yoy(lv.indpro), payems: yoy(lv.payems), income: yoy(lv.income) };
  const growth = [allOf(expandingZ(y.indpro), expandingZ(y.payems), expandingZ(y.income)), roll3(lv.cfnai)];
  const infl = [y.cpi, y.core];

  // skala: perubahan "biasa" (median mutlak sejak 1992) = 1, supaya COVID tidak menggencet peta
  const n0 = months.indexOf(NORM_FROM);
  const measures = src => src.flatMap(s => WINDOWS.map(k => {
    const d = diff(s, k);
    const abs = d.slice(n0).filter(v => v != null).map(Math.abs).sort((p, q) => p - q);
    return { d, scale: abs[Math.floor(abs.length / 2)] || 1 };
  }));
  const G = measures(growth), I = measures(infl);

  const rows = [];
  months.forEach((m, t) => {
    if (t < n0 || [...G, ...I].some(x => x.d[t] == null)) return; // hanya bulan yang datanya lengkap
    const votes = Object.fromEntries(PHASES.map(p => [p, 0]));
    for (let g = 0; g < 2; g++) for (let i = 0; i < 2; i++) for (let w = 0; w < 3; w++) votes[phaseOf(G[g * 3 + w].d[t], I[i * 3 + w].d[t])]++;
    const pos = M => M.reduce((s, x) => s + Math.max(-3, Math.min(3, x.d[t] / x.scale)), 0) / M.length;
    const g = pos(G), i = pos(I);
    const dot = phaseOf(g, i);
    const agree = Math.max(...Object.values(votes));
    // seri → ikut posisi titik kalau titiknya termasuk yang seri
    const top = PHASES.filter(p => votes[p] === agree);
    const phase = top.includes(dot) ? dot : top[0];
    rows.push({ m, t, g, i, phase, dot, agree, votes, gUp: G.filter(x => x.d[t] > 0).length, iUp: I.filter(x => x.d[t] > 0).length });
  });
  return { months, rows, y, cfnai3: growth[1] };
}

// tinggi: ≥10 dari 12 · sedang: 7–9 · peralihan: tidak ada mayoritas, atau titik & suara beda fase
const confidence = r => (r.agree <= 6 || r.dot !== r.phase ? "peralihan" : r.agree >= 10 ? "tinggi" : "sedang");

export async function computeCycle() {
  const keys = Object.keys(SERIES);
  const data = await Promise.all(keys.map(k => fetchFred(SERIES[k], START)));
  const { rows, y, cfnai3 } = buildCycle(Object.fromEntries(keys.map((k, n) => [k, data[n]])));
  const c = rows[rows.length - 1];
  if (!c) throw new Error("siklus: data tidak cukup");

  // fase berikutnya yang paling mungkin = sumbu yang paling dekat ke garis tengah berbalik arah
  const flip = Math.abs(c.g) <= Math.abs(c.i) ? "growth" : "inflation";
  const next = flip === "growth" ? phaseOf(-c.g, c.i) : phaseOf(c.g, -c.i);

  let since = c.m;
  for (let k = rows.length - 2; k >= 0 && rows[k].phase === c.phase; k--) since = rows[k].m;

  const read = s => ({ now: r2(s[c.t]), ago6: r2(s[c.t - 6]) });
  return {
    asOf: new Date().toISOString(),
    month: c.m,
    phase: c.phase,
    dot: c.dot,
    since,
    agree: c.agree,
    total: 12,
    votes: c.votes,
    confidence: confidence(c),
    growth: { pos: r2(c.g), up: c.gUp, of: 6 },
    inflation: { pos: r2(c.i), up: c.iUp, of: 6 },
    next: { phase: next, flip },
    readings: { indpro: read(y.indpro), payems: read(y.payems), income: read(y.income), cfnai3: read(cfnai3), cpi: read(y.cpi), core: read(y.core) },
    trail: rows.slice(-24).map(r => ({ m: r.m, g: r2(r.g), i: r2(r.i), phase: r.phase, agree: r.agree })),
    source: "FRED (St. Louis Fed)",
  };
}

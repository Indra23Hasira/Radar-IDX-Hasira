// Dipanggil GitHub Actions (.github/workflows/macro.yml) tiap pagi WIB.
// Hasilnya file statis data/macro.json yang dibaca dashboard.html — TIDAK pakai
// Firestore sama sekali, jadi gak makan kuota baca/tulis harian.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { computeMacro } from "./lib/macro.js";
import { computeCycle } from "./lib/cycle.js";

const OUT = new URL("../data/macro.json", import.meta.url);

const macro = await computeMacro({ includeIdr: true });
if (macro.errors.length) console.warn("Sebagian seri gagal:", macro.errors.join("; "));

// Kalau hampir semua sumber gagal, jangan timpa file lama yang masih bagus.
if (macro.errors.length >= 5) {
  console.error("Terlalu banyak seri gagal, data/macro.json tidak ditimpa.");
  process.exit(1);
}

// Riwayat skor ringkas (maks 260 hari) buat dilihat trennya & nanti diuji ke backtest.
let old = {};
if (existsSync(OUT)) {
  try { old = JSON.parse(readFileSync(OUT, "utf8")); } catch { old = {}; }
}
let history = old.history || [];
const day = macro.asOf.slice(0, 10);
history = history.filter(h => h.date !== day);
history.push({ date: day, score: macro.score, label: macro.label });
history = history.slice(-260);

// Jam siklus ekonomi AS (data bulanan). Dibaca Radar IDX (tab Hold) DAN Radar US (tab Siklus).
// Kalau gagal, pakai hasil terakhir yang masih ada — field `month` menunjukkan umur datanya.
let cycle = old.cycle || null;
try {
  cycle = await computeCycle();
  console.log(`Siklus: ${cycle.phase} (${cycle.agree}/${cycle.total}, ${cycle.confidence}), data s/d ${cycle.month}`);
} catch (err) {
  console.warn("Siklus gagal dihitung, pakai hasil terakhir:", err.message);
}

mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
writeFileSync(OUT, JSON.stringify({ ...macro, ...(cycle ? { cycle } : {}), history }, null, 2) + "\n");
console.log(`data/macro.json diperbarui: ${macro.score} (${macro.labelText})`);

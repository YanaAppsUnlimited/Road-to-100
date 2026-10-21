// Checks src/va-rules.json before it ships.
//   npm run check-rules            -> shape and sanity checks (runs automatically before every build)
//   npm run check-rules -- --print -> also prints every pay amount the app will show, laid out like VA's tables,
//                                     so each row can be compared to VA.gov to the cent.
import { readFileSync } from "node:fs";
import { validRules } from "../src/rules.js";
import { basicPay, smcLevelPay } from "../src/pay.js";

const rules = JSON.parse(readFileSync(new URL("../src/va-rules.json", import.meta.url), "utf8"));
const problems = [];
if (!validRules(rules)) problems.push("va-rules.json doesn't have the expected shape (see src/rules.js).");
else {
  const P = rules.pay, R = [30, 40, 50, 60, 70, 80, 90, 100];
  if (!(P.low[10] < P.low[20] && P.low[20] < P.table[30][0])) problems.push("Rates for 10%, 20% and 30% should increase.");
  R.slice(1).forEach((r, i) => P.table[r].forEach((v, c) => { if (!(v > P.table[R[i]][c])) problems.push(`table[${r}][${c}] (${v}) should be more than table[${R[i]}][${c}].`); }));
  R.forEach(r => { const t = P.table[r]; if (!(t[1] > t[0] && t[2] > t[1] && t[3] > t[0])) problems.push(`table[${r}]: expected alone < with spouse < with spouse and child, and alone < with child.`); });
  const L = P.smc.alone;
  if (!(L.L > P.table[100][0])) problems.push("SMC-L should be more than the 100% rate.");
  if (!(L.S > P.table[100][0] && L.S < L.L)) problems.push("SMC-S should be between the 100% rate and SMC-L.");
  ["L", "L½", "M", "M½", "N", "N½", "O/P", "R.1", "R.2/T"].reduce((a, b) => { if (!(L[b] > L[a])) problems.push(`SMC-${b} should be more than SMC-${a}.`); return b; });
  if (!rules.milestones.every((m, i, a) => i === 0 || m.at > a[i - 1].at)) problems.push("Milestones should be in increasing order.");
  if (!/^(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/.test(P.effective)) problems.push(`pay.effective should look like "December 1, 2026" (got "${P.effective}").`);
}
if (problems.length) { console.error("va-rules.json has problems:\n- " + problems.join("\n- ")); process.exit(1); }
console.log(`va-rules.json OK (updated ${rules.updated}, rates effective ${rules.pay.effective}).`);

if (process.argv.includes("--print")) {
  const P = rules.pay, f = n => n.toFixed(2), R = [30, 40, 50, 60, 70, 80, 90, 100];
  const rows = (title, combos) => {
    console.log("\n" + title);
    console.log(["Dependent status".padEnd(42), ...R.map(r => (r + "%").padStart(9))].join(""));
    combos.forEach(([label, d]) => console.log([label.padEnd(42), ...R.map(r => f(basicPay(P, r, d)).padStart(9))].join("")));
  };
  console.log(`\n10%: ${f(P.low[10])}   20%: ${f(P.low[20])}`);
  rows("Without children (VA table 1)", [
    ["Veteran alone (no dependents)", {}],
    ["With spouse (no parents or children)", { spouse: true }],
    ["With spouse and 1 parent", { spouse: true, parents: 1 }],
    ["With spouse and 2 parents", { spouse: true, parents: 2 }],
    ["With 1 parent (no spouse or children)", { parents: 1 }],
    ["With 2 parents (no spouse or children)", { parents: 2 }]
  ]);
  rows("With children (VA table 2)", [
    ["With spouse and 1 child", { spouse: true, kids: 1 }],
    ["With spouse, 1 child and 1 parent", { spouse: true, kids: 1, parents: 1 }],
    ["With spouse, 1 child and 2 parents", { spouse: true, kids: 1, parents: 2 }],
    ["With 1 child only (no spouse or parents)", { kids: 1 }],
    ["With 1 child and 1 parent (no spouse)", { kids: 1, parents: 1 }],
    ["With 1 child and 2 parents (no spouse)", { kids: 1, parents: 2 }]
  ]);
  console.log("\nAdded amounts (VA table 3)");
  [["Each additional child under 18", 4], ["Each additional child over 18 in school", 6], ["Spouse receiving Aid and Attendance", 7]]
    .forEach(([l, c]) => console.log([l.padEnd(42), ...R.map(r => f(P.table[r][c]).padStart(9))].join("")));
  console.log(`\nSMC-K per award: ${f(P.smc.k)}`);
  const L = Object.keys(P.smc.alone);
  const smcRows = [
    ["Veteran alone", {}], ["With spouse", { spouse: true }], ["With spouse and 1 parent", { spouse: true, parents: 1 }],
    ["With spouse and 2 parents", { spouse: true, parents: 2 }], ["With 1 parent", { parents: 1 }], ["With 2 parents", { parents: 2 }],
    ["With spouse and 1 child", { spouse: true, kids: 1 }], ["With 1 child only", { kids: 1 }],
    ["With spouse, 1 child and 1 parent", { spouse: true, kids: 1, parents: 1 }], ["With 1 child and 1 parent", { kids: 1, parents: 1 }]
  ];
  console.log("\nSpecial Monthly Compensation (no SMC-K)");
  console.log(["Dependent status".padEnd(36), ...L.map(l => l.padStart(10))].join(""));
  smcRows.forEach(([label, d]) => console.log([label.padEnd(36), ...L.map(l => f(smcLevelPay(P, l, d)).padStart(10))].join("")));
}

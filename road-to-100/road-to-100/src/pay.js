// Pure pay math shared by the app and by scripts/check-rules.mjs. PAY is the "pay" object from va-rules.json.
// d = {spouse, kids, parents, school, aa, k}: dependents and the number of SMC-K awards.

// VA basic monthly rate for a rating with dependents (no SMC-K).
export function basicPay(PAY, r, d) {
  if (r <= 0) return 0;
  if (r < 30) return PAY.low[r];
  const t = PAY.table[r], kids = d.kids || 0;
  const extra = Math.max(0, kids - 1) * t[4] + Math.min(2, Math.max(0, d.parents || 0)) * t[5] + Math.max(0, d.school || 0) * t[6] + (d.spouse && d.aa ? t[7] : 0);
  let base = t[0];
  if (d.spouse && kids > 0) base = t[2]; else if (d.spouse) base = t[1]; else if (kids > 0) base = t[3];
  return Math.round((base + extra) * 100) / 100;
}

const kTotal = (PAY, d) => PAY.smc.k * Math.min(3, Math.max(0, d.k || 0));
const aloneFor = (PAY, r) => r <= 0 ? 0 : r < 30 ? PAY.low[r] : PAY.table[r][0];

// Basic rate plus any SMC-K awards (the veteran's own rate plus SMC-K is capped at the SMC-L rate, 38 U.S.C. 1114(k)).
export function ratingPay(PAY, r, d) {
  const add = Math.max(0, Math.min(kTotal(PAY, d), PAY.smc.alone.L - aloneFor(PAY, r)));
  return Math.round((basicPay(PAY, r, d) + add) * 100) / 100;
}

// An SMC level replaces the basic rate; dependents add the same amounts as at 100%.
// SMC-K is added only to the levels in withK, capped at the SMC-L rate (SMC-S) or the SMC-O rate (SMC-L through N½).
export function smcLevelPay(PAY, level, d) {
  const a = PAY.smc.alone[level]; if (a == null) return 0;
  const dep = basicPay(PAY, 100, d) - PAY.table[100][0];
  let own = a;
  if (PAY.smc.withK.includes(level)) { const cap = level === "S" ? PAY.smc.alone.L : PAY.smc.alone["O/P"]; own = Math.min(a + kTotal(PAY, d), Math.max(a, cap)); }
  return Math.round((own + dep) * 100) / 100;
}

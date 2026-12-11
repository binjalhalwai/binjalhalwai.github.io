/* calc.js — pure calculation engine for Portfolio Review.
   No DOM, no network, no persistence. Every function here is deterministic and unit-testable.

   Corporate-action rules (user-specified):
   - Pending BONUS units cost Rs 0. Quantity rises, cost does not, so WACC falls.
   - Pending RIGHT units cost `rightPrice` each (default Rs 100). Quantity and cost both rise.
   - Bonus and right on the same scrip are applied together.
   - MeroShare (holdings) quantity is primary by default. The user may choose the WACC
     file quantity per scrip; cost is then WACC rate x the chosen quantity.
*/

export const num = (v) => {
  if (v == null || v === '') return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function round(n, d = 6) {
  if (!Number.isFinite(n)) return n;
  const f = Math.pow(10, d);
  return Math.round(n * f) / f;
}

/* ---------- formatting ---------- */
export function fmtIN(n, d = 2) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Compact Indian-style amount: 19.69 L, 1.57 Cr. Unsigned. */
export function compact(n, d = 2) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  const a = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (a >= 1e7) return sign + (a / 1e7).toFixed(d) + ' Cr';
  if (a >= 1e5) return sign + (a / 1e5).toFixed(d) + ' L';
  if (a >= 1e3) return sign + (a / 1e3).toFixed(d) + ' K';
  return sign + a.toFixed(0);
}

export function money(n, d = 2) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return 'Rs ' + fmtIN(Math.abs(n), d);
}

/** Signed amount with an explicit + / − and an "▲ / ▼" cue (not colour alone). */
export function signedMoney(n, d = 2) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  const sym = v > 0 ? '+' : v < 0 ? '−' : '';
  const cue = v > 0 ? '▲ ' : v < 0 ? '▼ ' : '';
  return cue + sym + 'Rs ' + fmtIN(Math.abs(v), d);
}

export function pct(n, d = 2, signed = true) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  const sign = signed && v > 0 ? '+' : v < 0 ? '−' : '';
  return sign + fmtIN(Math.abs(v), d) + '%';
}

/** Bandwidth-lite mask used by the privacy eye. Keeps percentages visible. */
export const MASK = '••••';

/* ---------- previous-close validation ---------- */
/**
 * Return { price, issue }. `issue` is '' when the previous-close value is a usable price.
 * Detects the classic mis-map where a *total value* column is used as a price, and flags
 * implausible day moves beyond the NEPSE 10% circuit so they never poison the portfolio total.
 */
export function resolvePrevClose(ltpRaw, prevCloseRaw, qty) {
  const ltp = num(ltpRaw);
  const pc = num(prevCloseRaw);
  if (!Number.isFinite(pc) || pc <= 0) return { price: NaN, issue: Number.isFinite(pc) ? 'invalid' : 'missing' };
  if (Number.isFinite(ltp) && ltp > 0 && qty > 0) {
    // A total "previous closing value" divided by quantity lands back near today's price.
    if (pc > ltp * 2) {
      const implied = pc / qty;
      if (Math.abs(implied - ltp) / ltp < 0.2) return { price: implied, issue: 'value-column' };
    }
    if (Math.abs(ltp - pc) / pc > 0.10) return { price: NaN, issue: 'implausible' };
  }
  return { price: pc, issue: '' };
}

/* ---------- per scrip ---------- */
export function applyScrip(row, ctx = {}) {
  const rightPrice = Number.isFinite(Number(ctx.rightPrice)) ? Number(ctx.rightPrice) : 100;
  const bonus = Math.max(0, Math.round(num(row.pendingBonus) || 0));
  const right = Math.max(0, Math.round(num(row.pendingRight) || 0));

  const msQty = num(row.qty);
  const waccQty = num(row.waccQty);
  const mismatch = Number.isFinite(waccQty) && Number.isFinite(msQty) && Math.abs(waccQty - msQty) > 1e-9;
  const choice = (ctx.qtyChoice && ctx.qtyChoice[row.scrip]) || 'ms';
  const baseQty = (choice === 'wacc' && Number.isFinite(waccQty)) ? waccQty : (Number.isFinite(msQty) ? msQty : 0);

  const rate = num(row.waccRate);
  let origCost = null;
  if (Number.isFinite(rate) && baseQty > 0) origCost = rate * baseQty;
  else if (Number.isFinite(num(row.totalCost))) origCost = num(row.totalCost);

  const adjustedQty = baseQty + bonus + right;
  const adjustedCost = origCost == null ? null : origCost + right * rightPrice;
  const adjustedWacc = adjustedCost != null && adjustedQty > 0 ? adjustedCost / adjustedQty : NaN;

  const ltp = num(row.ltp);
  const ltpUsed = Number.isFinite(ltp) ? ltp : num(row.prevClose);
  const ltpFallback = !Number.isFinite(ltp) && Number.isFinite(num(row.prevClose));

  const pc = resolvePrevClose(ltp, row.prevClose, baseQty);
  const currentValue = Number.isFinite(ltpUsed) ? adjustedQty * ltpUsed : NaN;
  const pl = adjustedCost != null && Number.isFinite(currentValue) ? currentValue - adjustedCost : NaN;
  const plPct = adjustedCost != null && adjustedCost > 0 && Number.isFinite(pl) ? (pl / adjustedCost) * 100 : NaN;

  const hasDay = Number.isFinite(ltp) && Number.isFinite(pc.price) && baseQty > 0;
  const dayChange = hasDay ? adjustedQty * (ltp - pc.price) : NaN;
  const dayChangePct = hasDay && pc.price ? ((ltp - pc.price) / pc.price) * 100 : NaN;

  const exBonusPrice = Number.isFinite(ltp) && baseQty + bonus > 0 ? (ltp * baseQty) / (baseQty + bonus) : NaN;
  const exBonusValue = Number.isFinite(exBonusPrice) ? exBonusPrice * (baseQty + bonus) : NaN;
  const cashNeeded = right * rightPrice;

  return {
    ...row,
    pendingBonus: bonus,
    pendingRight: right,
    msQty,
    waccQty: Number.isFinite(waccQty) ? waccQty : null,
    qtyMismatch: mismatch,
    qtyChoice: choice,
    baseQty,
    origCost,
    adjustedQty,
    adjustedCost,
    adjustedWacc,
    ltpUsed,
    ltpFallback,
    prevClosePrice: pc.price,
    prevCloseIssue: pc.issue,
    currentValue,
    pl,
    plPct,
    dayChange,
    dayChangePct,
    exBonusPrice,
    exBonusValue,
    cashNeeded,
    breakEven: adjustedWacc,
    weight: 0,
    contribution: NaN,
  };
}

/* ---------- portfolio ---------- */
export function computePortfolio(rawRows, ctx = {}) {
  const rows = rawRows.map((r) => applyScrip(r, ctx));
  const totalCurrentValue = rows.reduce((s, r) => s + (Number.isFinite(r.currentValue) ? r.currentValue : 0), 0);
  // Total portfolio value = market value of holdings + bank balance (ctx.bank, typed in by the user).
  const bank = Number.isFinite(ctx.bank) && ctx.bank > 0 ? ctx.bank : 0;
  const totalPortfolioValue = totalCurrentValue + bank;

  // Stock weight (%) = market value / total portfolio value x 100
  rows.forEach((r) => {
    r.weight = totalPortfolioValue > 0 && Number.isFinite(r.currentValue) ? (r.currentValue / totalPortfolioValue) * 100 : 0;
  });

  const costRows = rows.filter((r) => r.adjustedCost != null);
  const totalCost = costRows.reduce((s, r) => s + r.adjustedCost, 0);
  const totalPL = costRows.reduce((s, r) => s + (Number.isFinite(r.pl) ? r.pl : 0), 0);
  const plPct = totalCost > 0 ? (totalPL / totalCost) * 100 : NaN;

  rows.forEach((r) => {
    r.contribution = totalCost > 0 && Number.isFinite(r.pl) ? (r.pl / totalCost) * 100 : NaN;
  });

  const dayRows = rows.filter((r) => Number.isFinite(r.dayChange));
  const totalDayChange = dayRows.reduce((s, r) => s + r.dayChange, 0);
  const prevValue = dayRows.reduce((s, r) => s + (Number.isFinite(r.currentValue) ? r.currentValue - r.dayChange : 0), 0);
  const dayChangePct = prevValue > 0 ? (totalDayChange / prevValue) * 100 : NaN;

  const weightsFrac = rows.map((r) => Math.max(0, r.weight) / 100).filter((w) => w > 0);
  if (bank > 0 && totalPortfolioValue > 0) weightsFrac.push(bank / totalPortfolioValue);   // the bank balance counts as one position
  const hhi = weightsFrac.reduce((s, w) => s + w * w, 0);
  const effectiveHoldings = hhi > 0 ? 1 / hhi : 0;

  const sorted = rows.slice().filter((r) => Number.isFinite(r.currentValue)).sort((a, b) => b.currentValue - a.currentValue);
  const sumTop = (n) => sorted.slice(0, n).reduce((s, r) => s + r.currentValue, 0);
  const top1 = totalPortfolioValue > 0 ? (sumTop(1) / totalPortfolioValue) * 100 : 0;
  const top3 = totalPortfolioValue > 0 ? (sumTop(3) / totalPortfolioValue) * 100 : 0;
  const top5 = totalPortfolioValue > 0 ? (sumTop(5) / totalPortfolioValue) * 100 : 0;

  const lossRows = costRows.filter((r) => Number.isFinite(r.pl) && r.pl < 0);
  const profitRows = costRows.filter((r) => Number.isFinite(r.pl) && r.pl > 0);
  const lossCost = lossRows.reduce((s, r) => s + r.adjustedCost, 0);
  const pctCostInLoss = totalCost > 0 ? (lossCost / totalCost) * 100 : 0;
  const weightedLossDepth = lossCost > 0
    ? lossRows.reduce((s, r) => s + Math.abs(r.plPct) * r.adjustedCost, 0) / lossCost
    : 0;

  const completeRows = rows.filter((r) => r.adjustedCost != null && Number.isFinite(r.ltpUsed));
  const dataCompleteness = rows.length ? (completeRows.length / rows.length) * 100 : 0;

  const missingWacc = rows.filter((r) => r.adjustedCost == null);
  const ltpMissing = rows.filter((r) => !Number.isFinite(r.ltpUsed));
  const prevCloseFlagged = rows.filter((r) => r.prevCloseIssue && r.prevCloseIssue !== 'missing');

  const best = profitRows.slice().sort((a, b) => b.plPct - a.plPct)[0] || null;
  const worst = lossRows.slice().sort((a, b) => a.plPct - b.plPct)[0] || null;

  const sumValues = rows.reduce((s, r) => s + (Number.isFinite(r.currentValue) ? r.currentValue : 0), 0);
  const reconciliation = Math.abs(sumValues - totalCurrentValue) < 0.01;

  return {
    rows,
    totalCurrentValue,
    bankBalance: bank,
    totalPortfolioValue,
    cashPct: totalPortfolioValue > 0 ? (bank / totalPortfolioValue) * 100 : 0,
    totalCost,
    totalPL,
    plPct,
    totalDayChange,
    dayChangePct,
    dayChangeRows: dayRows.length,
    dayChangeExcluded: prevCloseFlagged.length,
    scripCount: rows.length,
    profitCount: profitRows.length,
    lossCount: lossRows.length,
    best,
    worst,
    hhi,
    effectiveHoldings,
    top1,
    top3,
    top5,
    pctCostInLoss,
    weightedLossDepth,
    dataCompleteness,
    missingWacc,
    ltpMissing,
    prevCloseFlagged,
    reconciliation,
    avgWeight: rows.length ? 100 / rows.length : 0,
  };
}

/* ---------- health score (rule-based, transparent) ---------- */
export const DEFAULT_HEALTH_WEIGHTS = { concentration: 30, diversification: 20, lossDepth: 25, data: 15, pending: 10 };

export function healthScore(result, cfg = {}) {
  const w = { ...DEFAULT_HEALTH_WEIGHTS, ...(cfg.weights || {}) };
  const conc = clamp(100 - Math.max(0, result.top1 - 20) * 2.5, 0, 100);
  const div = clamp((result.effectiveHoldings / 10) * 100, 0, 100);
  const loss = clamp(100 - result.weightedLossDepth * 2.5, 0, 100);
  const data = clamp(result.dataCompleteness, 0, 100);
  const pendingRows = result.rows.filter((r) => r.pendingBonus > 0 || r.pendingRight > 0);
  const pending = pendingRows.length === 0
    ? 100
    : (pendingRows.filter((r) => r.adjustedCost != null && Number.isFinite(r.ltpUsed)).length / pendingRows.length) * 100;

  const subs = { concentration: conc, diversification: div, lossDepth: loss, data, pending };
  const totalW = Object.values(w).reduce((s, x) => s + x, 0) || 1;
  const score = Math.round(Object.keys(subs).reduce((s, k) => s + subs[k] * (w[k] || 0), 0) / totalW);

  return {
    score: clamp(score, 0, 100),
    subs,
    weights: w,
    rules: {
      concentration: '100 − 2.5 × (largest holding % − 20), floored at 0. Full marks at 20% or less.',
      diversification: 'effective holdings ÷ 10 × 100, capped at 100. Effective = 1 ÷ HHI.',
      lossDepth: '100 − 2.5 × weighted average loss depth (%), floored at 0.',
      data: 'share of scrips with both cost and LTP available (%).',
      pending: 'share of scrips with pending bonus/right that have complete cost and price data; 100 when none are pending.',
    },
  };
}

/* ---------- transaction cost estimates ---------- */
export const DEFAULT_FEES = {
  commissionTiers: [
    { upTo: 50000, rate: 0.0036 },
    { upTo: 500000, rate: 0.0033 },
    { upTo: 2000000, rate: 0.0031 },
    { upTo: 10000000, rate: 0.0027 },
    { upTo: Infinity, rate: 0.0024 },
  ],
  minCommission: 10,
  nepseFeeRate: 0.00015, // NEPSE transaction fee on shares (often called the 0.015% SEBON fee)
  dpCharge: 25,          // per scrip per settlement day
  cgtShort: 0.05,        // resident individual, held <= 365 days, listed shares
  cgtLong: 0.0375,       // resident individual, held > 365 days, listed shares
  cgtSourceDate: '2026-09-22',
  feeSourceDate: '2024-05-14',
};

export function commissionFor(value, fees = DEFAULT_FEES) {
  const v = Math.max(0, num(value) || 0);
  if (v <= 0) return 0;
  const tier = fees.commissionTiers.find((t) => v <= t.upTo) || fees.commissionTiers[fees.commissionTiers.length - 1];
  return Math.max(fees.minCommission, v * tier.rate);
}

export function sellEstimate(row, ctx = {}) {
  const fees = { ...DEFAULT_FEES, ...(ctx.fees || {}) };
  const value = Number.isFinite(row.currentValue) ? row.currentValue : 0;
  const cost = row.adjustedCost != null ? row.adjustedCost : 0;
  const commission = commissionFor(value, fees);
  const nepseFee = value * fees.nepseFeeRate;
  const dp = fees.dpCharge;
  const charges = commission + nepseFee + dp;
  const gainBeforeTax = value - cost - charges;
  const heldLong = ctx.heldOverYear && ctx.heldOverYear[row.scrip] != null
    ? !!ctx.heldOverYear[row.scrip]
    : !!ctx.heldOverYearDefault;
  const cgtRate = heldLong ? fees.cgtLong : fees.cgtShort;
  const cgt = gainBeforeTax > 0 ? gainBeforeTax * cgtRate : 0;
  const net = value - charges - cgt;
  return {
    value, cost, commission, nepseFee, dp, charges, gainBeforeTax, heldLong, cgtRate, cgt, net,
    netPL: net - cost,
  };
}

export function totalsForSell(result, ctx = {}) {
  return result.rows.reduce((acc, r) => {
    const e = sellEstimate(r, ctx);
    acc.value += e.value; acc.charges += e.charges; acc.cgt += e.cgt; acc.net += e.net; acc.cost += e.cost;
    return acc;
  }, { value: 0, charges: 0, cgt: 0, net: 0, cost: 0 });
}

/* ---------- averaging, rebalance ---------- */
export function averagingPlan(row, addQtyRaw, addPriceRaw, ctx = {}) {
  const fees = { ...DEFAULT_FEES, ...(ctx.fees || {}) };
  const addQty = Math.max(0, Math.trunc(num(addQtyRaw) || 0));
  const addPrice = num(addPriceRaw);
  const baseQty = row.adjustedQty;
  const baseCost = row.adjustedCost != null ? row.adjustedCost : NaN;
  const ltp = row.ltpUsed;
  if (!Number.isFinite(addPrice) || addPrice <= 0 || addQty <= 0 || !Number.isFinite(baseCost)) {
    return { valid: false, addQty, addPrice, newQty: baseQty, newCost: baseCost, newWacc: row.adjustedWacc, breakEven: row.adjustedWacc, cash: NaN };
  }
  const buyValue = addQty * addPrice;
  const commission = commissionFor(buyValue, fees);
  const charges = commission + buyValue * fees.nepseFeeRate + fees.dpCharge;
  const cash = buyValue + charges;
  const newQty = baseQty + addQty;
  const newCost = baseCost + buyValue + charges;
  const newWacc = newQty > 0 ? newCost / newQty : NaN;
  return {
    valid: true, addQty, addPrice, buyValue, commission, charges, cash,
    newQty, newCost, newWacc, breakEven: newWacc,
    ltp, gainAtLtpPct: Number.isFinite(ltp) && ltp > 0 ? ((ltp - newWacc) / newWacc) * 100 : NaN,
  };
}

export function rebalanceTarget(row, targetPctRaw, totalValue, ctx = {}) {
  const fees = { ...DEFAULT_FEES, ...(ctx.fees || {}) };
  const targetPct = clamp(num(targetPctRaw) || 0, 0, 100);
  const ltp = row.ltpUsed;
  if (!Number.isFinite(ltp) || ltp <= 0) return { valid: false };
  const targetValue = (totalValue * targetPct) / 100;
  const deltaValue = targetValue - (Number.isFinite(row.currentValue) ? row.currentValue : 0);
  const units = Math.trunc(deltaValue / ltp); // no fractional units
  const tradeValue = Math.abs(units * ltp);
  const cost = units > 0 ? commissionFor(tradeValue, fees) + tradeValue * fees.nepseFeeRate + fees.dpCharge : 0;
  return {
    valid: true, targetPct, targetValue, deltaValue, units,
    side: units > 0 ? 'buy' : units < 0 ? 'sell' : 'hold',
    cash: units > 0 ? tradeValue + cost : 0,
    proceeds: units < 0 ? tradeValue - (commissionFor(tradeValue, fees) + tradeValue * fees.nepseFeeRate + fees.dpCharge) : 0,
  };
}

/* ---------- what-if ---------- */
export function simulate(rawRows, ctx, shockPct = 0, overrides = {}) {
  const shuffled = rawRows.map((r) => {
    const o = overrides[r.scrip];
    const ltp = (o != null && Number.isFinite(num(o))) ? num(o) : num(r.ltp);
    const shocked = Number.isFinite(ltp) ? ltp * (1 + shockPct / 100) : ltp;
    return { ...r, ltp: shocked };
  });
  return computePortfolio(shuffled, ctx);
}

/* ---------- CSV export ---------- */
export function exportCsv(rows, ctx = {}) {
  const header = ['Scrip', 'Qty (used)', 'WACC (orig)', 'Cost (orig)', 'Pending Bonus', 'Pending Right',
    'Adjusted Qty', 'Adjusted WACC', 'Adjusted Cost', 'LTP', 'Current Value', 'Unrealized P&L', 'P&L %',
    'Day Change', 'Day Change %', 'Weight %', 'Break-even', 'Ex-bonus price (est.)', 'Cash for rights', 'Notes'];
  const line = (vals) => vals.map((v) => {
    const s = v == null || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',');
  const out = [line(header)];
  for (const r of rows) {
    out.push(line([
      r.scrip, r.baseQty, r.waccRate, r.origCost, r.pendingBonus, r.pendingRight,
      r.adjustedQty, r.adjustedWacc, r.adjustedCost, r.ltp, r.currentValue, r.pl, r.plPct,
      r.dayChange, r.dayChangePct, r.weight, r.breakEven, r.exBonusPrice, r.cashNeeded,
      [r.waccMissing ? 'WACC missing' : '', r.qtyMismatch ? 'qty mismatch (' + r.waccQty + ')' : '',
       r.prevCloseIssue ? 'prev close: ' + r.prevCloseIssue : ''].filter(Boolean).join('; '),
    ]));
  }
  return out.join('\n');
}

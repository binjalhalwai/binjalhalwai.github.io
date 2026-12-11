/* report-model.js — pure, DOM-free helpers shared by the on-screen tabs and the PDF report.
   Nothing here reads the page, the network or storage. The same functions feed the screen
   and the PDF, so the numbers in both places can never drift apart.
   Every function takes plain data in and returns plain data out. */

import { fmtIN, pct } from './calc.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* ---------- Insights (Insights tab + PDF) ---------- */
/** fm = money formatter (the screen passes its mask-aware M, the PDF passes money). */
export function insightLines(result, thresholds, fm) {
  const out = [];
  const fix1 = (n) => fmtIN(n, 1);
  result.rows.filter((r) => r.weight > thresholds.concentration).forEach((r) => out.push({
    scrip: r.scrip, text: ' is ' + fix1(r.weight) + '% of your portfolio, above your ' + thresholds.concentration + '% threshold.',
  }));
  if (result.lossCount) out.push({ text: result.lossCount + ' of ' + result.scripCount + ' scrips are below WACC (' + pct(result.pctCostInLoss, 1, false) + ' of cost).' });
  if (result.profitCount) out.push({ text: result.profitCount + ' of ' + result.scripCount + ' scrips are above WACC.' });

  const pending = result.rows.filter((r) => r.pendingBonus > 0 || r.pendingRight > 0);
  if (pending.length) out.push({ text: 'Pending units on ' + pending.length + ' scrip(s) need ' + fm(pending.reduce((s, r) => s + r.cashNeeded, 0)) + ' cash for rights.' });

  if (result.missingWacc.length) out.push({ text: result.missingWacc.length + ' scrip(s) have no WACC, so their cost and P&L are excluded: ' + result.missingWacc.map((r) => r.scrip).join(', ') + '.' });
  if (result.ltpMissing.length) out.push({ text: result.ltpMissing.length + ' scrip(s) have no usable price.' });
  if (result.prevCloseFlagged.length) out.push({ text: result.prevCloseFlagged.length + ' previous-close value(s) look implausible and are left out of day change.' });

  const deep = result.rows.filter((r) => isNum(r.plPct) && r.plPct < -thresholds.loss);
  if (deep.length) out.push({ text: deep.length + ' scrip(s) are down more than ' + thresholds.loss + '%: ' + deep.map((r) => r.scrip).join(', ') + '.' });

  if (result.effectiveHoldings) out.push({ text: 'Your effective number of holdings is ' + result.effectiveHoldings.toFixed(2) + ' (top holding ' + fix1(result.top1) + '%, top 5 ' + fix1(result.top5) + '%).' });
  if (result.reconciliation) out.push({ ok: true, text: 'Reconciliation passed: the sum of scrip values equals the portfolio value.' });
  return out;
}

/* ---------- Attention list (Overview/Signals + PDF) ---------- */
export function attentionEntries(items, settings) {
  const out = [];
  const sigOf = (i) => (i.signal ? i.signal.signal : 'NA');
  const add = (item, text, tone) => out.push({ scrip: item.row.scrip, text, tone });
  items.filter((i) => sigOf(i) === 'SELL').forEach((i) => add(i, 'SELL signal — ' + (i.signal.score) + ' score. ' + (i.signal.reasons[0] ? i.signal.reasons[0].text : ''), 'bad'));
  items.filter((i) => sigOf(i) === 'PAUSED').forEach((i) => add(i, 'Signal paused: screener data is older than ' + settings.staleDays + ' trading days.', 'wa'));
  items.filter((i) => isNum(i.row.plPct) && i.row.plPct <= settings.bigLoss && i.market && i.market.trend === 'Downtrend')
    .forEach((i) => add(i, 'Down ' + Math.abs(i.row.plPct).toFixed(1) + '% and in a downtrend — loss-making and weakening.', 'bad'));
  items.filter((i) => i.row.pendingRight > 0).forEach((i) => add(i, i.row.pendingRight + ' right unit(s) pending — cash needed to subscribe.', 'wa'));
  items.filter((i) => !i.market).forEach((i) => add(i, 'No screener match for this symbol — signals rely on position data only.', 'mu'));
  items.filter((i) => i.row.waccMissing).slice(0, 5).forEach((i) => add(i, 'WACC is missing, so P&L and position evidence are excluded.', 'wa'));
  items.filter((i) => i.market && i.market.flags && i.market.flags.includes('LOSS')).forEach((i) => add(i, 'Latest reported net profit is negative (screener flag LOSS).', 'wa'));
  return out;
}

/* ---------- Risk: loss-depth buckets ---------- */
export const LOSS_BUCKETS = Object.freeze([
  { label: '0 to −10%', lo: -10, hi: 0 },
  { label: '−10% to −20%', lo: -20, hi: -10 },
  { label: 'Below −20%', lo: -Infinity, hi: -20 },
]);
export function lossBuckets(result) {
  return LOSS_BUCKETS.map((b) => {
    const rows = result.rows.filter((r) => isNum(r.plPct) && r.plPct >= b.lo && r.plPct < b.hi);
    return { label: b.label, rows, cost: rows.reduce((s, r) => s + (r.adjustedCost || 0), 0) };
  });
}

/* ---------- Sector exposure ---------- */
/** getTag(symbol) -> user tag; getMarket(symbol) -> screener record. Returns [{label, value}]. */
export function sectorExposure(rows, getTag, getMarket, bank = 0) {
  const sectors = new Map();
  rows.forEach((r) => {
    const m = getMarket(r.scrip);
    const s = getTag(r.scrip) || (m && m.sector) || 'Untagged';
    sectors.set(s, (sectors.get(s) || 0) + (isNum(r.currentValue) ? r.currentValue : 0));
  });
  const out = [...sectors.entries()].map(([label, value]) => ({ label, value }));
  if (isNum(bank) && bank > 0) out.push({ label: 'Bank balance', value: bank, color: '#2f6f73' });
  return out;
}

/* ---------- Valuation weighted by portfolio value ---------- */
export function valuationStats(rows, getMarket) {
  const weighted = (key) => {
    let sum = 0, w = 0;
    rows.forEach((r) => {
      const m = getMarket(r.scrip);
      const v = m ? m[key] : NaN;
      if (isNum(v) && isNum(r.currentValue) && r.currentValue > 0) { sum += v * r.currentValue; w += r.currentValue; }
    });
    return w > 0 ? sum / w : NaN;
  };
  const divIncome = rows.reduce((s, r) => {
    const m = getMarket(r.scrip);
    const dy = m && isNum(m.dividendYield) ? m.dividendYield : NaN;
    if (!isNum(dy) || !isNum(r.currentValue)) return s;
    return s + r.currentValue * (dy / 100);
  }, 0);
  return {
    pe: weighted('peAnnual'), pb: weighted('pb'), roe: weighted('roeAnnual'), divIncome,
    matched: rows.filter((r) => getMarket(r.scrip)).length, total: rows.length,
  };
}

/* ---------- Trend and RSI counts ---------- */
export function trendCounts(items) {
  const counts = { Uptrend: 0, Mixed: 0, Downtrend: 0, none: 0 };
  items.forEach((i) => { const t = i.market && i.market.trend; counts[t || 'none']++; });
  return counts;
}
export function rsiZones(items) {
  const zones = { Oversold: 0, Neutral: 0, Overbought: 0, 'n/a': 0 };
  items.forEach((i) => { zones[i.market && i.market.rsiZone ? i.market.rsiZone : 'n/a']++; });
  return zones;
}

/* ---------- Snapshot comparison (Compare tab + PDF) ---------- */
export function compareSnapshots(snapshot, holdings) {
  if (!snapshot || !snapshot.length) return null;
  const prevBy = new Map(snapshot.map((r) => [r.scrip, r]));
  const nowBy = new Map(holdings.map((r) => [r.scrip, r]));
  const all = [...new Set([...prevBy.keys(), ...nowBy.keys()])].sort();
  let newCount = 0, exitCount = 0;
  const rows = all.map((sym) => {
    const p = prevBy.get(sym), n = nowBy.get(sym);
    if (!p) newCount++;
    if (!n) exitCount++;
    const ltp = (n && isNum(n.ltp)) ? n.ltp : (p && isNum(p.ltp) ? p.ltp : NaN);
    const prevVal = p && isNum(ltp) ? p.qty * ltp : 0;
    const nowVal = n && isNum(ltp) ? n.qty * ltp : 0;
    return { sym, prevQty: p ? p.qty : 0, nowQty: n ? n.qty : 0, prevVal, nowVal, deltaVal: nowVal - prevVal };
  });
  return {
    rows, newCount, exitCount,
    qtyChanged: rows.filter((r) => r.prevQty !== r.nowQty && r.prevQty && r.nowQty).length,
    valueChange: rows.reduce((s, r) => s + r.deltaVal, 0),
  };
}

/* ---------- Break-even / gain needed ---------- */
export function gainNeeded(r) {
  return isNum(r.ltp) && r.ltp > 0 && isNum(r.breakEven) ? ((r.breakEven - r.ltp) / r.ltp) * 100 : NaN;
}

/* ---------- Static method notes (same text as the "How this was calculated" drawer) ---------- */
export const CALC_NOTES = Object.freeze([
  'Adjusted quantity = MeroShare balance + pending bonus + pending right units.',
  'Adjusted cost = original cost + (right units × right price). Bonus units add zero cost.',
  'Adjusted WACC = adjusted cost ÷ adjusted quantity.',
  'Value = adjusted quantity × LTP (previous close is used and flagged if LTP is missing).',
  'Unrealized P&L = value − adjusted cost. Return contribution = scrip P&L ÷ total cost.',
  'Day change = adjusted quantity × (LTP − previous close price). Rows implying a move beyond 10% are excluded.',
  'Stock weight = market value of the scrip ÷ total portfolio value × 100, where total portfolio value = market value of holdings + bank balance.',
  'HHI = sum of squared weights, with the bank balance counted as one position; effective holdings = 1 ÷ HHI. Concentration (top 1/3/5) uses the same base.',
  'The bank balance is typed in on the page (not read from your files). P&L, cost and day change are measured on holdings only.',
  'Ex-bonus price is an estimate: LTP × quantity ÷ (quantity + bonus). The market price adjusts at book close.',
]);

/* ---------- Whole-report model ---------- */
/** Assemble everything the PDF prints. `deps` carries the SAME functions the screen uses, so no
    calculation is repeated: computePortfolio output (`result`), healthScore output (`health`),
    signal items, simulate(), sellEstimate(), totalsForSell(), averagingPlan(), rebalanceTarget(). */
export function buildReportModel(input) {
  const {
    result, health, items, summary, info, cov, files, thresholds, signalSettings, rightPrice,
    fees, targetWeights, averaging, overrides, shock, deps, snapshot, holdings, generatedAt,
    getTag, getMarket, signalMeta, signalRules, trendRules, signalDisclaimer, signalPreset, waccOnly, bankBalance = 0,
  } = input;
  const rows = result.rows;
  const bank = isNum(bankBalance) && bankBalance > 0 ? bankBalance : 0;
  const byValue = rows.slice().sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0));
  const sectors = sectorExposure(rows, getTag, getMarket, bank);
  const sectorsTagged = sectors.some((s) => s.label !== 'Untagged' && s.label !== 'Bank balance');

  const ladder = [0, -10, -20, -30].map((s) => {
    const r = deps.simulate(s, {});
    return { shock: s, value: r.totalCurrentValue, total: r.totalCurrentValue + bank, loss: r.totalCurrentValue - result.totalCurrentValue, pl: r.totalPL };
  });
  const sim = deps.simulate(shock, overrides);
  const simHealth = deps.healthOf(sim);

  const rebalance = rows.map((r) => {
    const tw = targetWeights[r.scrip] ?? 0;
    return { row: r, target: tw, plan: deps.rebalanceTarget(r, tw, result.totalPortfolioValue) };
  });
  const rebalanceUsed = rebalance.some((x) => x.target > 0);

  const pendingRows = rows.filter((r) => r.pendingBonus > 0 || r.pendingRight > 0);
  const cashForRights = rows.reduce((s, r) => s + (isNum(r.cashNeeded) ? r.cashNeeded : 0), 0);

  const averagingRows = rows.map((r) => {
    const av = averaging[r.scrip] || {};
    return { row: r, need: gainNeeded(r), av, plan: deps.averagingPlan(r, av.qty || 0, av.price || 0) };
  });

  const sellRows = rows.map((r) => ({ row: r, est: deps.sellEstimate(r) }));
  const sellTotal = deps.totalsForSell();

  return {
    meta: {
      generatedAt, files, rightPrice, thresholds, signalPreset, waccOnly,
      screener: { ...info, coverage: cov },
    },
    result, health, rows, byValue, items, summary,
    bank: { balance: bank, market: result.totalCurrentValue, total: result.totalPortfolioValue, pct: result.cashPct },
    attention: attentionEntries(items, signalSettings),
    trend: trendCounts(items), rsi: rsiZones(items),
    gainers: rows.filter((r) => isNum(r.pl) && r.pl > 0).sort((a, b) => b.pl - a.pl).slice(0, 5),
    losers: rows.filter((r) => isNum(r.pl) && r.pl < 0).sort((a, b) => a.pl - b.pl).slice(0, 5),
    plTop: rows.filter((r) => isNum(r.pl)).sort((a, b) => Math.abs(b.pl) - Math.abs(a.pl)).slice(0, 20),
    valuation: info.loaded ? valuationStats(rows, getMarket) : null,
    sectors, sectorsTagged,
    insights: insightLines(result, thresholds, (n) => deps.fmtMoney(n)),
    lossBuckets: lossBuckets(result), ladder,
    rebalance, rebalanceUsed,
    actions: {
      pendingRows, cash: cashForRights,
      bonusUnits: rows.reduce((s, r) => s + r.pendingBonus, 0),
      rightUnits: rows.reduce((s, r) => s + r.pendingRight, 0),
    },
    scenario: { shock, sim, simHealth, overrideCount: Object.keys(overrides).length, overrides },
    averagingRows, sellRows, sellTotal, fees,
    compare: compareSnapshots(snapshot, holdings),
    signalMeta, signalRules, trendRules, signalDisclaimer, calcNotes: CALC_NOTES,
  };
}

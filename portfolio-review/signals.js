/* signals.js — transparent, rule-based Hold / Watch / Sell engine.
   Pure: no DOM, no storage, no network. Input is one portfolio row plus the matching
   screener record; output is a score, a confidence level, four evidence blocks and the
   exact rules that fired.

   The signal is INFORMATIONAL ONLY. It is not investment advice and not a recommendation
   to buy or sell. Every threshold is listed in SIGNAL_RULES and editable in the UI. */

import { isNum, trendLabel, rsiZone, RULES } from './market-signals.js';

export const DEFAULT_SIGNAL_SETTINGS = Object.freeze({
  weights: { trend: 30, technical: 20, fundamental: 30, position: 20 },
  staleDays: 3,
  minBlocks: 2,
  holdAt: 15,
  sellAt: -35,
  concentration: 20,
  bigLoss: -25,
  bigGain: 25,
});

export const PRESETS = Object.freeze({
  Conservative: {
    weights: { trend: 25, technical: 15, fundamental: 40, position: 20 },
    staleDays: 2, minBlocks: 3, holdAt: 20, sellAt: -45, concentration: 15, bigLoss: -20, bigGain: 20,
  },
  Balanced: { ...DEFAULT_SIGNAL_SETTINGS },
  Aggressive: {
    weights: { trend: 35, technical: 30, fundamental: 20, position: 15 },
    staleDays: 5, minBlocks: 2, holdAt: 10, sellAt: -25, concentration: 25, bigLoss: -30, bigGain: 30,
  },
});

export const SIGNAL_META = Object.freeze({
  HOLD: { label: 'Hold', icon: '✓', tone: 'hold', help: 'Evidence is neutral to positive; nothing in the rules forces a review.' },
  WATCH: { label: 'Watch', icon: '!', tone: 'watch', help: 'Mixed evidence or a weaker position; re-check the reasons before acting.' },
  SELL: { label: 'Sell', icon: '▼', tone: 'sell', help: 'Several evidence blocks are negative. Rule-based flag only, not advice.' },
  PAUSED: { label: 'Signal paused', icon: '⏸', tone: 'paused', help: 'Screener data is older than the stale limit, so a SELL is withheld.' },
  NA: { label: 'Insufficient data', icon: '?', tone: 'na', help: 'Fewer evidence blocks than the minimum required.' },
});

const clamp = (n, lo = -100, hi = 100) => Math.min(hi, Math.max(lo, n));

function block(name, score, reasons, available) {
  return { name, score: available ? Math.round(clamp(score)) : null, reasons, available };
}

/* ---------- evidence blocks ---------- */

export function trendBlock(m, settings = DEFAULT_SIGNAL_SETTINGS) {
  if (!m) return block('trend', 0, [], false);
  const reasons = [];
  let score = 0;
  let any = false;
  const trend = m.trend || trendLabel(m.ltp, m.sma20, m.sma50);
  if (trend) {
    any = true;
    score += trend === 'Uptrend' ? 45 : trend === 'Downtrend' ? -45 : 0;
    reasons.push({
      text: trend === 'Uptrend' ? 'Uptrend: price above both the 20-day and 50-day averages'
        : trend === 'Downtrend' ? 'Downtrend: price below both the 20-day and 50-day averages'
          : 'Sideways: the 20-day and 50-day averages do not line up',
      value: trend, tone: trend === 'Uptrend' ? 'ok' : trend === 'Downtrend' ? 'bad' : 'mu',
    });
  }
  if (isNum(m.trendChecks)) {
    any = true;
    score += (m.trendChecks - 2.5) * 10;
    reasons.push({ text: 'Trend checks passed: ' + m.trendChecks + ' of 5', value: m.trendChecks + '/5', tone: m.trendChecks >= 4 ? 'ok' : m.trendChecks <= 1 ? 'bad' : 'mu' });
  }
  if (isNum(m.rsRank)) {
    any = true;
    score += (m.rsRank - 50) * 0.4;
    reasons.push({ text: 'Relative strength rank ' + m.rsRank + ' of 99 against the screener universe', value: String(m.rsRank), tone: m.rsRank >= 70 ? 'ok' : m.rsRank <= 30 ? 'bad' : 'mu' });
  }
  if (isNum(m.rangePos)) {
    any = true;
    score += (m.rangePos - 50) * 0.3;
    reasons.push({ text: 'Price is at ' + Math.round(m.rangePos) + '% of its 52-week range', value: Math.round(m.rangePos) + '%', tone: m.rangePos >= 70 ? 'ok' : m.rangePos <= 30 ? 'bad' : 'mu' });
  }
  return block('trend', score, reasons, any);
}

export function technicalBlock(m) {
  if (!m) return block('technical', 0, [], false);
  const reasons = [];
  let score = 0;
  let any = false;
  if (isNum(m.rsi)) {
    any = true;
    const zone = rsiZone(m.rsi);
    if (zone === 'Overbought') { score -= 20; reasons.push({ text: 'RSI ' + m.rsi.toFixed(1) + ' — overbought zone (above 70)', value: 'RSI ' + m.rsi.toFixed(1), tone: 'bad' }); }
    else if (zone === 'Oversold') { score += 10; reasons.push({ text: 'RSI ' + m.rsi.toFixed(1) + ' — oversold zone (below 30)', value: 'RSI ' + m.rsi.toFixed(1), tone: 'wa' }); }
    else reasons.push({ text: 'RSI ' + m.rsi.toFixed(1) + ' — neutral zone', value: 'RSI ' + m.rsi.toFixed(1), tone: 'mu' });
  }
  if (isNum(m.macd)) {
    any = true;
    score += m.macd > 0 ? 20 : -20;
    reasons.push({ text: 'MACD is ' + (m.macd > 0 ? 'positive' : 'negative') + ' (' + m.macd.toFixed(2) + ')', value: m.macd.toFixed(2), tone: m.macd > 0 ? 'ok' : 'bad' });
  }
  if (isNum(m.stochastic)) {
    any = true;
    if (m.stochastic > 80) { score -= 8; reasons.push({ text: 'Stochastic ' + m.stochastic.toFixed(1) + ' — stretched near the top of its range', value: m.stochastic.toFixed(1), tone: 'bad' }); }
    else if (m.stochastic < 20) { score += 4; reasons.push({ text: 'Stochastic ' + m.stochastic.toFixed(1) + ' — near the bottom of its range', value: m.stochastic.toFixed(1), tone: 'wa' }); }
  }
  if (isNum(m.adx) && m.adx >= 25 && (m.trend === 'Uptrend' || m.trend === 'Downtrend')) {
    any = true;
    const dir = m.trend === 'Uptrend' ? 1 : -1;
    score += dir * 10;
    reasons.push({ text: 'ADX ' + m.adx.toFixed(1) + ' — the ' + m.trend.toLowerCase() + ' is trending strongly', value: m.adx.toFixed(1), tone: dir > 0 ? 'ok' : 'bad' });
  }
  if (isNum(m.m1) && isNum(m.m3)) {
    any = true;
    if (m.m1 > RULES.momentum1m && m.m3 > RULES.momentum3m) { score += 15; reasons.push({ text: 'Momentum: 1M ' + m.m1.toFixed(1) + '% and 3M ' + m.m3.toFixed(1) + '%', value: '+' + m.m1.toFixed(1) + '%', tone: 'ok' }); }
    else if (m.m1 < 0 && m.m3 < 0) { score -= 15; reasons.push({ text: 'Momentum: 1M ' + m.m1.toFixed(1) + '% and 3M ' + m.m3.toFixed(1) + '% — both negative', value: m.m1.toFixed(1) + '%', tone: 'bad' }); }
    else reasons.push({ text: 'Momentum is mixed (1M ' + m.m1.toFixed(1) + '%, 3M ' + m.m3.toFixed(1) + '%)', value: 'mixed', tone: 'mu' });
  }
  return block('technical', score, reasons, any);
}

export function fundamentalBlock(m) {
  if (!m) return block('fundamental', 0, [], false);
  const reasons = [];
  let score = 0;
  let any = false;
  if (isNum(m.pePercentile) && isNum(m.peAnnual) && m.peAnnual > 0) {
    any = true;
    score += ((50 - m.pePercentile) / 50) * 25;
    reasons.push({ text: 'P/E ' + m.peAnnual.toFixed(2) + (m.valuation ? ' — ' + m.valuation.toLowerCase() + ' versus the screener median' : ''), value: m.peAnnual.toFixed(2), tone: m.valuation === 'Cheap' ? 'ok' : m.valuation === 'Rich' ? 'bad' : 'mu' });
  } else if (isNum(m.peAnnual) && m.peAnnual <= 0) {
    any = true; score -= 25;
    reasons.push({ text: 'P/E is negative — the latest earnings base is a loss', value: m.peAnnual.toFixed(2), tone: 'bad' });
  }
  if (isNum(m.pbPercentile) && isNum(m.pb) && m.pb > 0) {
    any = true;
    score += ((50 - m.pbPercentile) / 50) * 20;
    reasons.push({ text: 'P/B ' + m.pb.toFixed(2) + ' versus the screener distribution', value: m.pb.toFixed(2), tone: m.pbPercentile <= 33 ? 'ok' : m.pbPercentile >= 67 ? 'bad' : 'mu' });
  }
  if (isNum(m.roePercentile) && isNum(m.roeAnnual)) {
    any = true;
    score += ((m.roePercentile - 50) / 50) * 20;
    reasons.push({ text: 'ROE ' + m.roeAnnual.toFixed(2) + '% versus peers', value: m.roeAnnual.toFixed(2) + '%', tone: m.roePercentile >= 67 ? 'ok' : m.roePercentile <= 33 ? 'bad' : 'mu' });
  }
  if (isNum(m.epsTtm)) {
    any = true;
    if (m.epsTtm > 0) { score += 10; reasons.push({ text: 'EPS (TTM) is positive at ' + m.epsTtm.toFixed(2), value: m.epsTtm.toFixed(2), tone: 'ok' }); }
    else { score -= 20; reasons.push({ text: 'EPS (TTM) is negative at ' + m.epsTtm.toFixed(2), value: m.epsTtm.toFixed(2), tone: 'bad' }); }
  }
  if (isNum(m.dividendYield) && m.dividendYield > 0) {
    any = true;
    score += Math.min(10, m.dividendYield * 2);
    reasons.push({ text: 'Dividend yield ' + m.dividendYield.toFixed(2) + '%', value: m.dividendYield.toFixed(2) + '%', tone: 'ok' });
  }
  if (isNum(m.qualityScore)) {
    any = true;
    score += ((m.qualityScore - 50) / 50) * 15;
    reasons.push({ text: 'Quality score ' + m.qualityScore + ' of 100 (ROE, ROA, margin, NPL)', value: String(m.qualityScore), tone: m.qualityScore >= 65 ? 'ok' : m.qualityScore <= 35 ? 'bad' : 'mu' });
  }
  for (const f of m.flags || []) {
    any = true;
    const pen = f === 'LOSS' ? -25 : f === 'PE>100' ? -10 : f === 'PB>15' ? -8 : -5;
    score += pen;
    reasons.push({ text: 'Flag ' + f + (m.flagText && m.flagText[f] ? ' — ' + m.flagText[f] : ''), value: f, tone: 'bad' });
  }
  return block('fundamental', score, reasons, any);
}

export function positionBlock(row, settings = DEFAULT_SIGNAL_SETTINGS) {
  if (!row) return block('position', 0, [], false);
  const reasons = [];
  let score = 0;
  let any = false;
  const plPct = isNum(row.plPct) ? row.plPct : null;
  if (plPct != null) {
    any = true;
    score += clamp(plPct, -50, 50) * 0.6;
    reasons.push({
      text: plPct >= 0 ? 'You are ' + plPct.toFixed(1) + '% above your adjusted WACC' : 'You are ' + Math.abs(plPct).toFixed(1) + '% below your adjusted WACC',
      value: plPct.toFixed(1) + '%', tone: plPct >= 0 ? 'ok' : 'bad',
    });
    if (plPct <= settings.bigLoss) { score -= 15; reasons.push({ text: 'Loss is deeper than your ' + settings.bigLoss + '% review threshold', value: plPct.toFixed(1) + '%', tone: 'bad' }); }
    if (plPct >= settings.bigGain) { score += 10; reasons.push({ text: 'Gain is above your ' + settings.bigGain + '% threshold', value: plPct.toFixed(1) + '%', tone: 'ok' }); }
  }
  if (isNum(row.weight) && row.weight > 0) {
    any = true;
    if (row.weight > settings.concentration * 2) { score -= 15; reasons.push({ text: 'Position is ' + row.weight.toFixed(1) + '% of the portfolio, more than twice your concentration limit', value: row.weight.toFixed(1) + '%', tone: 'bad' }); }
    else if (row.weight > settings.concentration) { score -= 8; reasons.push({ text: 'Position is ' + row.weight.toFixed(1) + '% of the portfolio, above your ' + settings.concentration + '% limit', value: row.weight.toFixed(1) + '%', tone: 'wa' }); }
    else if (row.weight < 10) { score += 5; reasons.push({ text: 'Position is ' + row.weight.toFixed(1) + '% of the portfolio — concentration is not an issue', value: row.weight.toFixed(1) + '%', tone: 'ok' }); }
  }
  if (row.pendingBonus > 0) {
    any = true; score += 3;
    reasons.push({ text: row.pendingBonus + ' bonus unit(s) pending — they add quantity at zero cost', value: '+' + row.pendingBonus, tone: 'ok' });
  }
  if (row.pendingRight > 0) {
    any = true; score -= 5;
    reasons.push({ text: row.pendingRight + ' right unit(s) pending — they need cash to subscribe', value: row.pendingRight + ' units', tone: 'wa' });
  }
  if (row.waccMissing) {
    any = false;
    reasons.push({ text: 'No WACC for this scrip, so the position block is unavailable', value: 'n/a', tone: 'mu' });
  }
  return block('position', score, reasons, any);
}

/* ---------- score, confidence, verdict ---------- */

function confidenceOf(blocks, score, settings) {
  const live = blocks.filter((b) => b.available && b.score != null);
  if (!live.length) return 'Low';
  const agree = live.filter((b) => (score >= 0 ? b.score >= 0 : b.score < 0)).length;
  if (live.length >= 3 && agree === live.length && Math.abs(score) >= 30) return 'High';
  if (live.length >= settings.minBlocks && agree >= Math.ceil(live.length / 2)) return 'Medium';
  return 'Low';
}

export function computeSignal({ row, market, settings = DEFAULT_SIGNAL_SETTINGS, dataAgeDays = null, dataDate = '' } = {}) {
  const merged = Object.assign({ ...DEFAULT_SIGNAL_SETTINGS }, settings || {});
  const weights = Object.assign({ ...DEFAULT_SIGNAL_SETTINGS.weights }, (settings && settings.weights) || {});
  const blocks = [trendBlock(market, merged), technicalBlock(market), fundamentalBlock(market), positionBlock(row, merged)];
  const live = blocks.filter((b) => b.available && b.score != null);
  let wsum = 0;
  let sum = 0;
  for (const b of live) {
    const w = Math.max(0, Number(weights[b.name]) || 0);
    wsum += w;
    sum += b.score * w;
  }
  const score = wsum > 0 ? Math.round(clamp(sum / wsum)) : 0;
  const confidence = confidenceOf(blocks, score, merged);
  const stale = isNum(dataAgeDays) && dataAgeDays > merged.staleDays;

  let signal;
  if (!live.length || live.length < merged.minBlocks) signal = 'NA';
  else if (stale) signal = 'PAUSED';
  else if (score >= merged.holdAt) signal = 'HOLD';
  else if (score <= merged.sellAt) signal = 'SELL';
  else signal = 'WATCH';

  const reasons = live.flatMap((b) => b.reasons.map((r) => ({ ...r, block: b.name })));
  return {
    signal,
    score,
    confidence,
    blocks,
    reasons,
    blockCount: live.length,
    agreement: blocks.map((b) => (b.available && b.score != null ? (b.score > 5 ? 1 : b.score < -5 ? -1 : 0) : null)),
    dataAgeDays: isNum(dataAgeDays) ? dataAgeDays : null,
    dataDate: dataDate || '',
    stale,
    detail: SIGNAL_META[signal].help,
  };
}

/* ---------- portfolio summary ---------- */

export function summarizeSignals(items) {
  const out = {
    counts: { HOLD: 0, WATCH: 0, SELL: 0, PAUSED: 0, NA: 0 },
    value: { HOLD: 0, WATCH: 0, SELL: 0, PAUSED: 0, NA: 0 },
    totalValue: 0,
    downtrendValue: 0,
    matched: 0,
    withSignal: 0,
  };
  for (const it of items || []) {
    const sig = it.signal ? it.signal.signal : 'NA';
    const value = isNum(it.row && it.row.currentValue) ? it.row.currentValue : 0;
    out.counts[sig] = (out.counts[sig] || 0) + 1;
    out.value[sig] = (out.value[sig] || 0) + value;
    out.totalValue += value;
    if (it.market && it.market.trend === 'Downtrend') out.downtrendValue += value;
    if (it.market) out.matched++;
    if (sig !== 'NA') out.withSignal++;
  }
  out.downtrendPct = out.totalValue > 0 ? (out.downtrendValue / out.totalValue) * 100 : 0;
  for (const k of Object.keys(out.value)) out.value[k + 'Pct'] = out.totalValue > 0 ? (out.value[k] / out.totalValue) * 100 : 0;
  return out;
}

/** 2x2 bucket combining trend strength and the position's P&L sign. */
export function quadrantOf(item) {
  if (!item || !item.market) return null;
  const y = item.signal && item.signal.blocks ? (item.signal.blocks.find((b) => b.name === 'trend')?.score ?? 0) : 0;
  const pl = item.row && isNum(item.row.plPct) ? item.row.plPct : null;
  if (pl == null) return null;
  // The published trend label wins; the block score is the fallback when the label is Mixed.
  const up = item.market.trend === 'Uptrend' ? true : item.market.trend === 'Downtrend' ? false : y >= 0;
  const profit = pl >= 0;
  return up && profit ? 'Uptrend + in profit' : up && !profit ? 'Uptrend + below WACC'
    : !up && profit ? 'Downtrend + in profit' : 'Downtrend + below WACC';
}

/* ---------- published rule table ---------- */

export const SIGNAL_RULES = Object.freeze([
  ['Trend block', 'Uptrend = LTP > SMA20 > SMA50; Downtrend = LTP < SMA20 < SMA50; otherwise Mixed', 'Screener technical rules'],
  ['Trend block', 'Trend checks 0-5 (LTP>SMA50, SMA20>SMA50, ≤25% below 52w high, ≥30% above 52w low, RS rank ≥70): each check above 2.5 adds to the score', 'Screener derived column'],
  ['Trend block', 'RS rank 1-99 (3M 40%, 6M 30%, 1Y 30% percentile): 50 is neutral', 'Screener RS rank'],
  ['Trend block', 'Position in the 52-week range: 0% = at the low, 100% = at the high', 'Screener 52-week columns'],
  ['Technical block', 'RSI < 30 oversold (+10), RSI > 70 overbought (−20)', 'Screener RSI'],
  ['Technical block', 'MACD > 0 (+20), MACD < 0 (−20)', 'Screener MACD'],
  ['Technical block', 'Stochastic > 80 (−8), < 20 (+4)', 'Screener Stochastic'],
  ['Technical block', 'ADX ≥ 25 adds ±10 in the direction of the trend', 'Screener ADX'],
  ['Technical block', '1M > 10% and 3M > 10% (+15); both negative (−15)', 'Screener momentum signals'],
  ['Fundamental block', 'P/E percentile: cheaper than the median is positive, richer is negative; negative P/E −25', 'Screener P/E (Annu.) distribution'],
  ['Fundamental block', 'P/B percentile ±20; ROE percentile ±20; quality score ±15', 'Screener P/B, ROE, Quality Score'],
  ['Fundamental block', 'EPS (TTM) > 0 (+10), < 0 (−20); dividend yield adds up to +10', 'Screener EPS and Dividend Yield'],
  ['Fundamental block', 'Flags: LOSS −25, PE>100 −10, PB>15 −8, OLD/ROE>60/YLD>12 −5 each', 'Screener data-quality flags'],
  ['Position block', 'P&L vs adjusted WACC: −50% to +50% scaled to −30…+30', 'Your uploaded files'],
  ['Position block', 'Weight above the concentration limit −8; above twice the limit −15; below 10% +5', 'Your portfolio weights'],
  ['Position block', 'Bonus pending +3; right pending −5 (cash needed)', 'Your pending units'],
  ['Verdict', 'Score ≥ hold threshold = HOLD; score ≤ sell threshold = SELL; otherwise WATCH', 'Editable in the settings drawer'],
  ['Verdict', 'Fewer than the minimum evidence blocks = Insufficient data', 'Editable in the settings drawer'],
  ['Verdict', 'Screener data older than the stale limit = Signal paused (SELL withheld)', 'Editable in the settings drawer'],
  ['Confidence', 'High = 3+ blocks agree and |score| ≥ 30; Medium = minimum blocks with a majority; otherwise Low', 'Derived from block agreement'],
]);

/** Disclaimer shown on every signal view and in print/export. */
export const SIGNAL_DISCLAIMER = 'Rule-based signals computed from the website’s screener data and your uploaded files. '
  + 'Informational only, not investment advice or a recommendation to buy or sell. '
  + 'Check prices and fundamentals independently before acting.';

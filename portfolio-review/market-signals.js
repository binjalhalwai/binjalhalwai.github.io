/* market-signals.js — canonical trend / technical / quality rules.
   These mirror the rules the Stock Screener tab (SCREENER_BLOCK in nepse_news_hub.py) already
   uses, so both pages label the same company the same way:

     Trend        Uptrend   = LTP > SMA20 > SMA50
                  Downtrend = LTP < SMA20 < SMA50
                  otherwise  Mixed
     Trend checks (0-5) = (LTP>SMA50) + (SMA20>SMA50) + (% below 52w high <= 25)
                          + (% above 52w low >= 30) + (RS rank >= 70)
     RS Rank (1-99) = weighted percentile of 3M (0.4), 6M (0.3), 1Y (0.3)
     Quality Score  = average percentile of ROE, ROA, NPM (+ 100 - NPL percentile)
     RSI zones      Oversold < 30, Overbought > 70
     Flags          LOSS (negative latest net profit), OLD (older report), PE>100, PB>15,
                    ROE>60, YLD>12

   Pure functions, no DOM, no storage. Thresholds are exported so the UI and tests can quote
   the same numbers. */

export const RULES = Object.freeze({
  smaFast: 20,
  smaSlow: 50,
  rsiOversold: 30,
  rsiOverbought: 70,
  nearHighPct: 5,
  trendCheckBelowHigh: 25,
  trendCheckAboveLow: 30,
  trendCheckRs: 70,
  highPe: 100,
  highPb: 15,
  highRoe: 60,
  highYield: 12,
  momentum1m: 10,
  momentum3m: 10,
});

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Uptrend / Downtrend / Mixed — exactly the screener rule. */
export function trendLabel(ltp, sma20, sma50) {
  if (!isNum(ltp) || !isNum(sma20) || !isNum(sma50)) return null;
  if (ltp > sma20 && sma20 > sma50) return 'Uptrend';
  if (ltp < sma20 && sma20 < sma50) return 'Downtrend';
  return 'Mixed';
}

/** Single recent trend reading from LTP vs SMA20 only (short-term colour). */
export function shortTrend(ltp, sma20) {
  if (!isNum(ltp) || !isNum(sma20)) return null;
  if (ltp > sma20) return 'up';
  if (ltp < sma20) return 'down';
  return 'flat';
}

export function rsiZone(rsi) {
  if (!isNum(rsi)) return null;
  if (rsi < RULES.rsiOversold) return 'Oversold';
  if (rsi > RULES.rsiOverbought) return 'Overbought';
  return 'Neutral';
}

/** Percentile helper shaped like the screener's pr(): values strictly below v, 0-100. */
export function percentileFactory(values) {
  const a = values.filter(isNum).sort((x, y) => x - y);
  return (v) => {
    if (!isNum(v) || a.length < 2) return null;
    let lo = 0;
    while (lo < a.length && a[lo] < v) lo++;
    // The screener formula is 100*lo/(n-1); clamping keeps a percentile a percentile
    // (its own maximum would otherwise read 125) without changing any ranking.
    return Math.min(100, (100 * lo) / (a.length - 1));
  };
}

/** RS Rank 1-99, exactly the screener formula. */
export function rsRank(m, pct) {
  if (!m || !pct) return null;
  const parts = [
    [pct.p3(m.m3), 0.4],
    [pct.p6(m.m6), 0.3],
    [pct.p1(m.y1), 0.3],
  ].filter((x) => x[0] != null);
  const w = parts.reduce((a, x) => a + x[1], 0);
  if (parts.length < 2 || w < 0.6) return null;
  return Math.max(1, Math.min(99, Math.round(parts.reduce((a, x) => a + x[0] * x[1], 0) / w)));
}

/** Trend checks 0-5 (the screener's "5 of 5" trend leaders test). */
export function trendChecks(m, rank) {
  if (!m) return null;
  const { ltp, sma20, sma50, below52, above52 } = m;
  if (![ltp, sma20, sma50, below52, above52].every(isNum) || !isNum(rank)) return null;
  return (ltp > sma50 ? 1 : 0) + (sma20 > sma50 ? 1 : 0) + (below52 <= RULES.trendCheckBelowHigh ? 1 : 0)
    + (above52 >= RULES.trendCheckAboveLow ? 1 : 0) + (rank >= RULES.trendCheckRs ? 1 : 0);
}

/** Quality score 0-100 (the screener's Quality Score). */
export function qualityScore(m, pct) {
  if (!m || !pct) return null;
  const parts = [pct.roe(m.roeAnnual), pct.roa(m.roaAnnual), pct.npm(m.npm)];
  const npl = pct.npl(m.npl);
  if (npl != null) parts.push(100 - npl);
  const q = parts.filter((x) => x != null);
  return q.length >= 2 ? Math.round(q.reduce((a, b) => a + b, 0) / q.length) : null;
}

/** Period index used for the OLD flag: fiscal year * 4 + quarter. */
export function periodIndex(fiscalYear, qtr) {
  const y = parseInt(String(fiscalYear || '').slice(0, 4), 10);
  const q = parseInt(String(qtr || '').replace(/\D/g, ''), 10);
  return Number.isNaN(y) || Number.isNaN(q) ? null : y * 4 + q;
}

/** Data-quality flags, same set and thresholds as the screener. */
export function stockFlags(m, newestPeriod) {
  const f = [];
  if (isNum(m.netProfit) && m.netProfit < 0) f.push('LOSS');
  const per = periodIndex(m.fiscalYear, m.qtr);
  if (newestPeriod != null && per != null && per < newestPeriod) f.push('OLD');
  if (isNum(m.peAnnual) && m.peAnnual > RULES.highPe) f.push('PE>100');
  if (isNum(m.pb) && m.pb > RULES.highPb) f.push('PB>15');
  if (isNum(m.roeAnnual) && m.roeAnnual > RULES.highRoe) f.push('ROE>60');
  if (isNum(m.dividendYield) && m.dividendYield > RULES.highYield) f.push('YLD>12');
  return f;
}

export const FLAG_TEXT = Object.freeze({
  LOSS: 'Latest reported net profit is negative',
  OLD: 'Latest report is older than the newest period in the export',
  'PE>100': 'P/E above 100: usually a very small earnings base',
  'PB>15': 'P/B above 15: unusually high versus book value',
  'ROE>60': 'ROE above 60% (annualised from one quarter): check seasonality',
  'YLD>12': 'Dividend yield above 12%: check the dividend is regular',
});

/** Latest report period across the dataset, for the OLD flag. */
export function newestPeriod(rows) {
  let mx = null;
  for (const r of rows || []) {
    const p = periodIndex(r.fiscalYear, r.qtr);
    if (p != null && (mx == null || p > mx)) mx = p;
  }
  return mx;
}

/**
 * Enrich normalized market rows with the screener-derived fields.
 * Rows are plain objects (see market-data.js); the returned array is new objects,
 * never mutating the input.
 */
export function enrichMarketRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const pct = {
    p3: percentileFactory(list.map((r) => r.m3)),
    p6: percentileFactory(list.map((r) => r.m6)),
    p1: percentileFactory(list.map((r) => r.y1)),
    roe: percentileFactory(list.map((r) => r.roeAnnual)),
    roa: percentileFactory(list.map((r) => r.roaAnnual)),
    npm: percentileFactory(list.map((r) => r.npm)),
    npl: percentileFactory(list.map((r) => r.npl)),
    pe: percentileFactory(list.filter((r) => isNum(r.peAnnual) && r.peAnnual > 0).map((r) => r.peAnnual)),
    pb: percentileFactory(list.filter((r) => isNum(r.pb) && r.pb > 0).map((r) => r.pb)),
    roePos: percentileFactory(list.filter((r) => isNum(r.roeAnnual)).map((r) => r.roeAnnual)),
    yield: percentileFactory(list.map((r) => r.dividendYield)),
  };
  const newest = newestPeriod(list);
  return list.map((r) => {
    const rank = rsRank(r, pct);
    const checks = trendChecks(r, rank);
    const trend = trendLabel(r.ltp, r.sma20, r.sma50);
    const quality = qualityScore(r, pct);
    const flags = stockFlags(r, newest);
    const pePct = pct.pe(r.peAnnual);
    // Valuation badge relative to the market's own P/E distribution (never a fixed "fair value").
    const valuation = !isNum(r.peAnnual) || r.peAnnual <= 0 ? null
      : pePct == null ? null : pePct <= 33 ? 'Cheap' : pePct >= 67 ? 'Rich' : 'Fair';
    return Object.assign({}, r, {
      rsRank: rank,
      trendChecks: checks,
      trend,
      shortTrend: shortTrend(r.ltp, r.sma20),
      rsiZone: rsiZone(r.rsi),
      qualityScore: quality,
      flags,
      valuation,
      pePercentile: pePct,
      pbPercentile: pct.pb(r.pb),
      roePercentile: pct.roePos(r.roeAnnual),
      yieldPercentile: pct.yield(r.dividendYield),
      newestPeriod: newest,
      // distance metrics (percent), null when the input is missing
      distSma20: isNum(r.ltp) && isNum(r.sma20) && r.sma20 > 0 ? (r.ltp / r.sma20 - 1) * 100 : null,
      distSma50: isNum(r.ltp) && isNum(r.sma50) && r.sma50 > 0 ? (r.ltp / r.sma50 - 1) * 100 : null,
      distVwap180: isNum(r.ltp) && isNum(r.vwap180) && r.vwap180 > 0 ? (r.ltp / r.vwap180 - 1) * 100 : null,
      // position in the 52-week range, 0 = at the low, 100 = at the high
      rangePos: isNum(r.low52) && isNum(r.high52) && r.high52 > r.low52 && isNum(r.ltp)
        ? Math.max(0, Math.min(100, ((r.ltp - r.low52) / (r.high52 - r.low52)) * 100)) : null,
    });
  });
}

/** Technical state flags used by the signal engine and the Technicals tab. */
export function technicalState(m) {
  if (!m) return null;
  const out = {
    rsiZone: rsiZone(m.rsi),
    macdPositive: isNum(m.macd) ? m.macd > 0 : null,
    macd: isNum(m.macd) ? m.macd : null,
    stochastic: isNum(m.stochastic) ? m.stochastic : null,
    adx: isNum(m.adx) ? m.adx : null,
    rvi: isNum(m.rvi) ? m.rvi : null,
    momentum1m: isNum(m.m1) ? m.m1 : null,
    momentum3m: isNum(m.m3) ? m.m3 : null,
    momentum6m: isNum(m.m6) ? m.m6 : null,
    momentum1y: isNum(m.y1) ? m.y1 : null,
  };
  return out;
}

/** Rows for the "How signals work" / rules table. */
export const TREND_RULE_ROWS = Object.freeze([
  ['Trend', 'Uptrend', 'LTP > SMA20 > SMA50', 'Screener technical rules'],
  ['Trend', 'Downtrend', 'LTP < SMA20 < SMA50', 'Screener technical rules'],
  ['Trend', 'Mixed', 'Anything else', 'Screener technical rules'],
  ['Trend', 'Trend checks', '0-5: LTP>SMA50, SMA20>SMA50, ≤25% below 52w high, ≥30% above 52w low, RS rank ≥ 70', 'Screener derived column'],
  ['Technical', 'RSI', 'Oversold < 30, Overbought > 70', 'Screener RSI column'],
  ['Technical', 'MACD', 'Positive above 0, negative below', 'Screener MACD column'],
  ['Technical', 'Momentum', '1M > 10% and 3M > 10% is strong; both negative is weak', 'Screener signals tab'],
  ['Fundamental', 'Valuation badge', 'Cheap = bottom third of the screener P/E distribution, Rich = top third', 'Derived percentile'],
  ['Fundamental', 'Quality score', 'Average percentile of ROE, ROA, NPM (+ inverse NPL)', 'Screener quality score'],
  ['Fundamental', 'Flags', 'LOSS, OLD, PE>100, PB>15, ROE>60, YLD>12', 'Screener data-quality flags'],
]);

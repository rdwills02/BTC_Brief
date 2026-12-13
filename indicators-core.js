/* indicators-core.js - item 74: Radar's reproduction of the "Bret indicator pack" lines and signals.
 * PURE: no DOM, no fetch, no storage. Display only - nothing here feeds a verdict, gate, score, order or capture file.
 * Consumed by radar.html (browser global `BretIndicators`) and by Node (require) for the tests.
 * Formula source: "Radar Assessment - Bret Indicator Pack Deep Dive - 2026-12-12", sections 16 and 18.
 *
 * Input: candles = [{time, open, high, low, close}, ...] oldest first (the daily array the page already holds).
 * Every series returned is an array aligned 1:1 with `candles`; a bar with no value yet (warm-up) holds null.
 * Events are arrays of {i, time, ...} with i = index into `candles`.
 *
 * Conventions (TradingView's, which the originals run on):
 *   SMA(n): null until n values exist; null if any value in the window is null.
 *   EMA(n): alpha 2/(n+1), seeded with the SMA of the first n non-null values.
 *   RMA(n): Wilder average, alpha 1/n, seeded the same way.
 *   WMA(n): weights n..1 (newest heaviest).
 *   crossover(a,b) at t: a[t] > b[t] and a[t-1] <= b[t-1];  crossunder mirrored.
 *   A stochastic whose window is flat (highest == lowest) has no value (null) on that bar.
 */
(function (root) {
  'use strict';
  var VERSION = '74.1';
  var TSI_WEIGHTS = [0.27793, 0.31173, 0.21420, 0.11474, 0.05193, 0.02044, 0.00696, 0.00195, 0.00035, -0.00004, -0.00009, -0.00006, -0.00003, -0.00002];

  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function nulls(n) { var a = new Array(n); for (var i = 0; i < n; i++) a[i] = null; return a; }
  function col(candles, k) { var a = new Array(candles.length); for (var i = 0; i < candles.length; i++) { var v = candles[i] ? candles[i][k] : null; a[i] = isNum(v) ? v : null; } return a; }

  function sma(src, n) {
    var out = nulls(src.length), sum = 0, cnt = 0;
    for (var i = 0; i < src.length; i++) {
      if (src[i] != null) { sum += src[i]; cnt++; }
      if (i >= n) { if (src[i - n] != null) { sum -= src[i - n]; cnt--; } }
      if (i >= n - 1 && cnt === n) {
        /* exact window sum (the running sum is only used to know the window is full; recomputing avoids drift) */
        var s = 0; for (var k = i - n + 1; k <= i; k++) s += src[k];
        out[i] = s / n;
      }
    }
    return out;
  }
  /* shared recursive average: seed = SMA of the first n non-null values, then prev + alpha * (x - prev); a null input bar gives a null output and leaves the state unchanged */
  function recAvg(src, n, alpha) {
    var out = nulls(src.length), seedSum = 0, seedCnt = 0, prev = null;
    for (var i = 0; i < src.length; i++) {
      var x = src[i]; if (x == null) continue;
      if (prev === null) {
        seedSum += x; seedCnt++;
        if (seedCnt === n) { prev = seedSum / n; out[i] = prev; }
      } else { prev = prev + alpha * (x - prev); out[i] = prev; }
    }
    return out;
  }
  function ema(src, n) { return recAvg(src, n, 2 / (n + 1)); }
  function rma(src, n) { return recAvg(src, n, 1 / n); }
  function wma(src, n) {
    var out = nulls(src.length), den = n * (n + 1) / 2;
    for (var i = n - 1; i < src.length; i++) {
      var s = 0, ok = true;
      for (var k = 0; k < n; k++) { var v = src[i - k]; if (v == null) { ok = false; break; } s += v * (n - k); }
      if (ok) out[i] = s / den;
    }
    return out;
  }
  function highest(src, n) { var out = nulls(src.length); for (var i = n - 1; i < src.length; i++) { var m = -Infinity, ok = true; for (var k = 0; k < n; k++) { var v = src[i - k]; if (v == null) { ok = false; break; } if (v > m) m = v; } if (ok) out[i] = m; } return out; }
  function lowest(src, n) { var out = nulls(src.length); for (var i = n - 1; i < src.length; i++) { var m = Infinity, ok = true; for (var k = 0; k < n; k++) { var v = src[i - k]; if (v == null) { ok = false; break; } if (v < m) m = v; } if (ok) out[i] = m; } return out; }
  /* 100 * (x - lowest n) / (highest n - lowest n), on ONE series (closes only for TSI / ERI; the RSI for the screener) */
  function stochOf(src, n) {
    var hi = highest(src, n), lo = lowest(src, n), out = nulls(src.length);
    for (var i = 0; i < src.length; i++) { if (hi[i] == null || src[i] == null) continue; var d = hi[i] - lo[i]; if (d > 0) out[i] = 100 * (src[i] - lo[i]) / d; }
    return out;
  }
  function crossover(a, b, i) { return i > 0 && a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null && a[i] > b[i] && a[i - 1] <= b[i - 1]; }
  function crossunder(a, b, i) { return i > 0 && a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null && a[i] < b[i] && a[i - 1] >= b[i - 1]; }
  function constant(n, v) { var a = new Array(n); for (var i = 0; i < n; i++) a[i] = v; return a; }
  function timeAt(candles, i) { return candles[i] ? candles[i].time : null; }

  function trueRange(candles) {
    var out = nulls(candles.length);
    for (var i = 0; i < candles.length; i++) {
      var c = candles[i]; if (!c || !isNum(c.high) || !isNum(c.low)) continue;
      var pc = i > 0 && candles[i - 1] && isNum(candles[i - 1].close) ? candles[i - 1].close : null;
      out[i] = pc == null ? c.high - c.low : Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }
    return out;
  }
  function atr(candles, n) { return rma(trueRange(candles), n); }
  /* Wilder RSI */
  function rsi(close, n) {
    var up = nulls(close.length), dn = nulls(close.length);
    for (var i = 1; i < close.length; i++) { if (close[i] == null || close[i - 1] == null) continue; var ch = close[i] - close[i - 1]; up[i] = ch > 0 ? ch : 0; dn[i] = ch < 0 ? -ch : 0; }
    var au = rma(up, n), ad = rma(dn, n), out = nulls(close.length);
    for (var j = 0; j < close.length; j++) { if (au[j] == null || ad[j] == null) continue; out[j] = ad[j] === 0 ? 100 : au[j] === 0 ? 0 : 100 - 100 / (1 + au[j] / ad[j]); }
    return out;
  }
  function macdLine(close) { var f = ema(close, 12), s = ema(close, 26), out = nulls(close.length); for (var i = 0; i < close.length; i++) if (f[i] != null && s[i] != null) out[i] = f[i] - s[i]; return out; }

  /* 1. Signal Line Pro: MACD = EMA12 - EMA26; signal = SMA9 of MACD; events = MACD crossing its signal */
  function signalLinePro(candles) {
    var close = col(candles, 'close'), m = macdLine(close), sig = sma(m, 9), ev = [];
    for (var i = 1; i < close.length; i++) {
      if (crossover(m, sig, i)) ev.push({ i: i, time: timeAt(candles, i), type: 'crossUp' });
      else if (crossunder(m, sig, i)) ev.push({ i: i, time: timeAt(candles, i), type: 'crossDown' });
    }
    return { macd: m, signal: sig, events: ev };
  }

  /* 2. Trend Pro: line = RMA(2*RMA(close,6) - RMA(close,13), 3). dir: +1 rising, -1 falling (a flat bar keeps the previous direction), null before two values exist.
     Bells use the EMA9 signal (not Signal Line Pro's SMA9). */
  function trendPro(candles) {
    var close = col(candles, 'close'), n = close.length, r6 = rma(close, 6), r13 = rma(close, 13), raw = nulls(n), i;
    for (i = 0; i < n; i++) if (r6[i] != null && r13[i] != null) raw[i] = 2 * r6[i] - r13[i];
    var line = rma(raw, 3), dir = nulls(n), turns = [];
    for (i = 1; i < n; i++) {
      if (line[i] == null || line[i - 1] == null) continue;
      dir[i] = line[i] > line[i - 1] ? 1 : line[i] < line[i - 1] ? -1 : dir[i - 1];
      if (dir[i] === 1 && dir[i - 1] === -1) turns.push({ i: i, time: timeAt(candles, i), type: 'turnUp' });
      else if (dir[i] === -1 && dir[i - 1] === 1) turns.push({ i: i, time: timeAt(candles, i), type: 'turnDown' });
    }
    var m = macdLine(close), sigE = ema(m, 9), bells = [], armed = false;
    for (i = 1; i < n; i++) {
      if (m[i] == null || sigE[i] == null) { armed = false; continue; }
      if (crossover(m, sigE, i)) {
        if (m[i] < 0) armed = true;
        else { armed = false; bells.push({ i: i, time: timeAt(candles, i), type: 'bell2' }); }
      }
      if (armed) {
        if (!(m[i] > sigE[i])) armed = false;
        else if (i >= 4 && close[i] != null && close[i - 4] != null && close[i] > close[i - 4]) { bells.push({ i: i, time: timeAt(candles, i), type: 'bell' }); armed = false; }
      }
    }
    return { line: line, dir: dir, turns: turns, macd: m, signalEma9: sigE, bells: bells };
  }

  /* 3. Dynamic ATR: one ratcheting trail. p = previous trail (0 before the first bar that has an ATR), sl = mult * ATR(len). */
  function atrTrail(candles, len, mult) {
    var close = col(candles, 'close'), a = atr(candles, len), out = nulls(close.length), p = 0;
    for (var i = 0; i < close.length; i++) {
      if (a[i] == null || close[i] == null) continue;
      var c = close[i], pc = i > 0 && close[i - 1] != null ? close[i - 1] : c, sl = mult * a[i], t;
      if (c > p && pc > p) t = Math.max(p, c - sl);
      else if (c < p && pc < p) t = Math.min(p, c + sl);
      else if (c > p) t = c - sl;
      else t = c + sl;
      out[i] = t; p = t;
    }
    return out;
  }
  /* fast = 0.5 x ATR(5), slow = 3 x ATR(10). Entry = fast moves from below the slow trail to above it; Exit = the reverse.
     Side is tracked as a state (an exact tie keeps the previous side) so Entry and Exit strictly alternate. */
  function dynamicAtr(candles) {
    var fast = atrTrail(candles, 5, 0.5), slow = atrTrail(candles, 10, 3), ev = [], side = 0;
    for (var i = 0; i < fast.length; i++) {
      if (fast[i] == null || slow[i] == null) continue;
      var s = fast[i] > slow[i] ? 1 : fast[i] < slow[i] ? -1 : side;
      if (side === -1 && s === 1) ev.push({ i: i, time: timeAt(candles, i), type: 'entry' });
      else if (side === 1 && s === -1) ev.push({ i: i, time: timeAt(candles, i), type: 'exit' });
      side = s;
    }
    return { fast: fast, slow: slow, events: ev };
  }

  function hullMa(close, n) {
    var half = Math.floor(n / 2), sq = Math.floor(Math.sqrt(n)), a = wma(close, half), b = wma(close, n), raw = nulls(close.length);
    for (var i = 0; i < close.length; i++) if (a[i] != null && b[i] != null) raw[i] = 2 * a[i] - b[i];
    return wma(raw, sq);
  }
  /* 4. TSI PRO: X = 14-bar stochastic of closes only; line = fixed 14-weight smoother of X; signal = EMA3 of line.
     state: 1 green (line > signal AND Hull MA 13 rising), -1 red (line < signal AND Hull falling), 0 neither, null no value. */
  function tsiPro(candles) {
    var close = col(candles, 'close'), n = close.length, X = stochOf(close, 14), line = nulls(n), W = TSI_WEIGHTS, i, k;
    for (i = W.length - 1; i < n; i++) {
      var s = 0, ok = true;
      for (k = 0; k < W.length; k++) { var v = X[i - k]; if (v == null) { ok = false; break; } s += W[k] * v; }
      if (ok) line[i] = s;
    }
    var sig = ema(line, 3), hull = hullMa(close, 13), state = nulls(n), ev = [];
    for (i = 1; i < n; i++) {
      if (line[i] == null || sig[i] == null || hull[i] == null || hull[i - 1] == null) continue;
      var up = hull[i] > hull[i - 1], dn = hull[i] < hull[i - 1];
      state[i] = (line[i] > sig[i] && up) ? 1 : (line[i] < sig[i] && dn) ? -1 : 0;
      if (state[i] === 1 && line[i] < 20) ev.push({ i: i, time: timeAt(candles, i), type: 'oversold' });
      else if (state[i] === -1 && line[i] > 80) ev.push({ i: i, time: timeAt(candles, i), type: 'overbought' });
    }
    return { x: X, line: line, signal: sig, hull: hull, state: state, events: ev };
  }

  /* 5. ERI PRO: K = SMA3 of the 5-bar closes-only stochastic; Keltner = EMA20 +/- 1 x ATR(10).
     Arrows: K crosses back through 20 (up) / 80 (down), was at or beyond 10 / 90 within the previous 4 bars, close strictly inside the channel.
     ideal: the same with 3 / 97. Every ideal arrow is an arrow (ideal is a flag on the arrow event).
     Blocks: 3-bar fair value gaps whose middle bar's body exceeds 2 x the running mean of |close-open|/open over every candle supplied up to and including the bar that completes the gap.
     opts.fullHistory true = the caller supplied the coin's whole history; otherwise every block carries approx:true. */
  function eriPro(candles, opts) {
    var close = col(candles, 'close'), n = close.length, K = sma(stochOf(close, 5), 3), mid = ema(close, 20), a = atr(candles, 10), upper = nulls(n), lower = nulls(n), i, k;
    for (i = 0; i < n; i++) if (mid[i] != null && a[i] != null) { upper[i] = mid[i] + a[i]; lower[i] = mid[i] - a[i]; }
    var arrows = [], c20 = constant(n, 20), c80 = constant(n, 80);
    for (i = 1; i < n; i++) {
      if (upper[i] == null || close[i] == null) continue;
      var inside = close[i] > lower[i] && close[i] < upper[i]; if (!inside) continue;
      var up = crossover(K, c20, i), dn = !up && crossunder(K, c80, i); if (!up && !dn) continue;
      var mn = Infinity, mx = -Infinity;
      for (k = 1; k <= 4; k++) { var v = i - k >= 0 ? K[i - k] : null; if (v == null) continue; if (v < mn) mn = v; if (v > mx) mx = v; }
      if (up && mn <= 10) arrows.push({ i: i, time: timeAt(candles, i), type: 'up', ideal: mn <= 3 });
      else if (dn && mx >= 90) arrows.push({ i: i, time: timeAt(candles, i), type: 'down', ideal: mx >= 97 });
    }
    var blocks = [], sum = 0, cnt = 0, approx = !(opts && opts.fullHistory), body = nulls(n);
    for (i = 0; i < n; i++) {
      var c = candles[i];
      if (c && isNum(c.open) && isNum(c.close) && c.open !== 0) { body[i] = (c.close - c.open) / c.open; sum += Math.abs(body[i]); cnt++; }
      if (i < 2 || !cnt || body[i - 1] == null) continue;
      var c0 = candles[i - 2], c1 = candles[i - 1]; if (!c || !c0 || !c1 || !isNum(c.low) || !isNum(c.high) || !isNum(c0.high) || !isNum(c0.low)) continue;
      var thr = 2 * sum / cnt;
      if (c.low > c0.high && c1.close > c0.high && body[i - 1] > thr) blocks.push({ i: i, time: c.time, startI: i - 2, startTime: c0.time, type: 'bull', bottom: c0.high, top: c.low, mid: (c0.high + c.low) / 2, approx: approx });
      else if (c.high < c0.low && c1.close < c0.low && -body[i - 1] > thr) blocks.push({ i: i, time: c.time, startI: i - 2, startTime: c0.time, type: 'bear', bottom: c.high, top: c0.low, mid: (c.high + c0.low) / 2, approx: approx });
    }
    return { k: K, mid: mid, upper: upper, lower: lower, arrows: arrows, blocks: blocks, blocksApprox: approx };
  }

  /* 6. RSI PRO lines: line = EMA2 of Wilder RSI14; avg = SMA14 of that line. (Divergence circles are not reproduced.) */
  function rsiPro(candles) {
    var r = rsi(col(candles, 'close'), 14), line = ema(r, 2), avg = sma(line, 14);
    return { rsi: r, line: line, avg: avg };
  }

  /* 7. Radar Screener arrow on the supplied (daily) candles: StochRSI(14,14,3,3); up when K > D. dir: 1 up, -1 down (K <= D), null no value. */
  function screenerArrow(candles) {
    var r = rsi(col(candles, 'close'), 14), K = sma(stochOf(r, 14), 3), D = sma(K, 3), dir = nulls(r.length);
    for (var i = 0; i < r.length; i++) if (K[i] != null && D[i] != null) dir[i] = K[i] > D[i] ? 1 : -1;
    var last = null; for (var j = r.length - 1; j >= 0; j--) if (dir[j] != null) { last = { i: j, time: timeAt(candles, j), dir: dir[j], k: K[j], d: D[j] }; break; }
    return { k: K, d: D, dir: dir, last: last };
  }

  function computeAll(candles, opts) {
    candles = Array.isArray(candles) ? candles : [];
    return { version: VERSION, n: candles.length, signalLine: signalLinePro(candles), trend: trendPro(candles), atr: dynamicAtr(candles), tsi: tsiPro(candles), eri: eriPro(candles, opts), rsi: rsiPro(candles), screener: screenerArrow(candles) };
  }

  var api = {
    VERSION: VERSION, TSI_WEIGHTS: TSI_WEIGHTS.slice(),
    sma: sma, ema: ema, rma: rma, wma: wma, highest: highest, lowest: lowest, stochOf: stochOf, trueRange: trueRange, atr: atr, rsi: rsi, macdLine: macdLine, hullMa: hullMa, atrTrail: atrTrail,
    signalLinePro: signalLinePro, trendPro: trendPro, dynamicAtr: dynamicAtr, tsiPro: tsiPro, eriPro: eriPro, rsiPro: rsiPro, screenerArrow: screenerArrow, computeAll: computeAll
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BretIndicators = api;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null));

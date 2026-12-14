/* indicators-core.js - item 74 (+ item 75-A: computeWindow, block live rule; item 75-C: toWeekly, mergeLive): Radar's momentum-overlay lines and signals.
 * PURE: no DOM, no fetch, no storage. Display only - nothing here feeds a verdict, gate, score, order or capture file.
 * Consumed by radar.html (browser global `RadarIndicators`) and by Node (require) for the tests.
 * Formula source: local research notes.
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
  var VERSION = '75.3';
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
     Bells use the EMA9 signal (not Signal Line Pro's SMA9), and a cross test that tolerates a missing previous bar (see below). */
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
    /* item 75-B: the count. MACD = EMA12 - EMA26, signal = EMA9(MACD) (SMA-seeded, as everywhere in this file). One counter c runs over the whole
       series, starting at 0:
         MACD above its signal AND close above the close 4 bars earlier      -> c += 1; the bar carries the label ((c - 1) mod 9) + 1
         MACD not above its signal AND close below the close 4 bars earlier  -> c = 0 (reset); no label
         anything else                                                        -> pause: c unchanged, no label (a bar under the signal that still
                                                                                 closes above close[4], a bar above the signal that does not, a tie)
       A bar where MACD, the signal or close[i - 4] has no value changes nothing (c is still 0 at the start of the history).
       countState = ((c - 1) mod 9) + 1 after the bar's own update, 0 when c is 0 - defined on labelled and paused bars alike.
       Bell: on the bar where c goes from 0 to 1 - 'bell' (early) when MACD is below zero on that bar, else 'bell2' (trend).
       stripe = label is 2; stripeState = state is 2. */
    var m = macdLine(close), sigE = ema(m, 9), bells = [], count = new Array(n), countState = new Array(n), stripe = new Array(n), stripeState = new Array(n), c = 0;
    for (i = 0; i < n; i++) {
      count[i] = 0;
      if (m[i] != null && sigE[i] != null && i >= 4 && close[i] != null && close[i - 4] != null) {
        var above = m[i] > sigE[i];
        if (above && close[i] > close[i - 4]) {
          c++; count[i] = ((c - 1) % 9) + 1;
          if (c === 1) bells.push({ i: i, time: timeAt(candles, i), type: m[i] < 0 ? 'bell' : 'bell2' });
        } else if (!above && close[i] < close[i - 4]) c = 0;
      }
      countState[i] = c > 0 ? ((c - 1) % 9) + 1 : 0;
      stripe[i] = count[i] === 2; stripeState[i] = countState[i] === 2;
    }
    return { line: line, dir: dir, turns: turns, macd: m, signalEma9: sigE, bells: bells, count: count, countState: countState, stripe: stripe, stripeState: stripeState };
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
     opts.fullHistory true = the caller supplied the coin's whole history; otherwise every block carries approx:true.
     Item 75b - display rule measured on the original: a bullish block is live until a LATER bar's low < the block's bottom; a bearish block is
     live until a later bar's high > the block's BOTTOM (the original compares against the bottom for both kinds; reproduced as is).
     Every block carries removedI (index of the first removing bar, null while live), live (as of the last candle supplied) and the box span
     boxFrom = t-1 ... boxTo = t+5 (t = i, the bar that completes the gap; boxTo may lie past the last candle). */
  function blockRemovedAt(candles, b) {
    for (var k = b.i + 1; k < candles.length; k++) {
      var c = candles[k]; if (!c) continue;
      if (b.type === 'bull' ? (isNum(c.low) && c.low < b.bottom) : (isNum(c.high) && c.high > b.bottom)) return k;
    }
    return null;
  }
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
    var live = 0;
    for (i = 0; i < blocks.length; i++) { var b = blocks[i]; b.removedI = blockRemovedAt(candles, b); b.live = b.removedI === null; b.boxFrom = b.i - 1; b.boxTo = b.i + 5; if (b.live) live++; }
    return { k: K, mid: mid, upper: upper, lower: lower, arrows: arrows, blocks: blocks, blocksApprox: approx, liveCount: live };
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

  /* Item 75h: a run of events of the same type on consecutive bars keeps its first event only (one OB / OS mark per run). */
  function runStarts(events) {
    var out = [], prev = null;
    for (var i = 0; i < (events || []).length; i++) { var e = events[i]; if (!(prev && prev.type === e.type && e.i === prev.i + 1)) out.push(e); prev = e; }
    return out;
  }

  /* Item 75a: every indicator is computed on `full` (the whole cached daily history up to the window's last bar) and the result is returned in
     the SAME structure as computeAll, re-indexed to `windowCandles` (matched by time): arrays are cut to the window, events carry the window
     index in i (and the full-series index in fullI), events before the window are dropped.
     window.prefix = number of full-series bars before the window's first bar. window.warmup = max(0, 60 - prefix) (opts.warmBars) is returned
     for information only: NOTHING is suppressed because of it (revision 2026-12-13: a short cache is a young coin's whole history, and the
     original draws its early signals too) - every event that computes is returned.
     eri.blocks = blocks FORMED on a window bar (window indices; startI / boxFrom may be negative, boxTo may be >= n).
     eri.boxes  = every block that is live as of the last bar and whose box t-1 ... t+5 intersects the window, including blocks formed before the
                  window (window indices, so i may be negative).
     eri.liveCount = number of live blocks in the whole series, drawn or not.
     If the window is not a contiguous run of `full` (or `full` is empty) the indicators are computed on the window alone (window.source 'window'). */
  function computeWindow(full, windowCandles, opts) {
    var win = Array.isArray(windowCandles) ? windowCandles : [], n = win.length, i, src = 'full';
    full = Array.isArray(full) ? full : [];
    var WARM = (opts && isNum(opts.warmBars) && opts.warmBars >= 0) ? Math.floor(opts.warmBars) : 60, off = -1;
    if (n && full.length >= n && win[0]) { for (i = full.length - n; i >= 0; i--) { if (full[i] && full[i].time === win[0].time) { off = i; break; } } }
    if (off >= 0) { for (i = 0; i < n; i++) { if (!win[i] || !full[off + i] || full[off + i].time !== win[i].time) { off = -1; break; } } }
    if (off < 0) { full = win; off = 0; src = 'window'; }
    var D = computeAll(full, opts), prefix = off, warm = Math.min(n, Math.max(0, WARM - prefix));
    function cut(a) { return a.slice(off, off + n); }
    function evs(list) {
      var out = [];
      for (var k = 0; k < list.length; k++) {
        var e = list[k], wi = e.i - off; if (wi < 0 || wi >= n) continue;
        var c = {}; for (var key in e) c[key] = e[key]; c.i = wi; c.fullI = e.i; out.push(c);
      }
      return out;
    }
    function blk(b) {
      var c = {}; for (var key in b) c[key] = b[key];
      c.fullI = b.i; c.i = b.i - off; c.startI = b.startI - off; c.boxFrom = b.boxFrom - off; c.boxTo = b.boxTo - off; c.removedI = b.removedI === null ? null : b.removedI - off;
      return c;
    }
    var blocks = [], boxes = [], live = 0;
    for (i = 0; i < D.eri.blocks.length; i++) {
      var b = D.eri.blocks[i], wi = b.i - off;
      if (b.live) live++;
      if (wi >= 0 && wi < n) blocks.push(blk(b));
      if (b.live && b.boxTo >= off && b.boxFrom <= off + n - 1) boxes.push(blk(b));
    }
    var sk = cut(D.screener.k), sd = cut(D.screener.d), sdir = cut(D.screener.dir), last = null;
    for (i = n - 1; i >= 0; i--) if (sdir[i] != null) { last = { i: i, time: timeAt(win, i), dir: sdir[i], k: sk[i], d: sd[i] }; break; }
    return {
      version: VERSION, n: n,
      window: { n: n, fullN: full.length, prefix: prefix, warmup: warm, warmBars: WARM, source: src },
      signalLine: { macd: cut(D.signalLine.macd), signal: cut(D.signalLine.signal), events: evs(D.signalLine.events) },
      trend: { line: cut(D.trend.line), dir: cut(D.trend.dir), turns: evs(D.trend.turns), macd: cut(D.trend.macd), signalEma9: cut(D.trend.signalEma9), bells: evs(D.trend.bells), count: cut(D.trend.count), countState: cut(D.trend.countState), stripe: cut(D.trend.stripe), stripeState: cut(D.trend.stripeState) },
      atr: { fast: cut(D.atr.fast), slow: cut(D.atr.slow), events: evs(D.atr.events) },
      tsi: { x: cut(D.tsi.x), line: cut(D.tsi.line), signal: cut(D.tsi.signal), hull: cut(D.tsi.hull), state: cut(D.tsi.state), events: evs(D.tsi.events) },
      eri: { k: cut(D.eri.k), mid: cut(D.eri.mid), upper: cut(D.eri.upper), lower: cut(D.eri.lower), arrows: evs(D.eri.arrows), blocks: blocks, boxes: boxes, blocksApprox: D.eri.blocksApprox, liveCount: live },
      rsi: { rsi: cut(D.rsi.rsi), line: cut(D.rsi.line), avg: cut(D.rsi.avg) },
      screener: { k: sk, d: sd, dir: sdir, last: last }
    };
  }

  /* ---- item 75-C: weekly bars and the live-bar merge (pure helpers for the chart; display only) ---- */
  var DAY = 86400, WEEK = 7 * DAY, MONDAY0 = 4 * DAY;   /* 1970-01-05 00:00 UTC, a Monday */
  function weekStart(t) { var d = (t - MONDAY0) % WEEK; if (d < 0) d += WEEK; return t - d; }
  /* toWeekly(daily): daily bars (oldest first) grouped into weeks that start Monday 00:00 UTC. Weekly bar: time = that Monday 00:00 UTC,
     open = the first day's open, high = max high, low = min low, close = the last day's close, volume = sum of the days' volumes (null when no day
     carries a number). A partial first week is kept and the current, unfinished week is the last bar. A week that contains a bar flagged
     live (mergeLive) is flagged live too. Bars without a finite time / open / high / low / close are skipped. */
  function toWeekly(daily) {
    var out = [], cur = null;
    if (!daily || !daily.length) return out;
    for (var i = 0; i < daily.length; i++) {
      var b = daily[i];
      if (!b || !isNum(b.time) || !isNum(b.open) || !isNum(b.high) || !isNum(b.low) || !isNum(b.close)) continue;
      var w = weekStart(b.time);
      if (!cur || cur.time !== w) { cur = { time: w, open: b.open, high: b.high, low: b.low, close: b.close, volume: null }; out.push(cur); }
      else { if (b.high > cur.high) cur.high = b.high; if (b.low < cur.low) cur.low = b.low; cur.close = b.close; }
      if (isNum(b.volume)) cur.volume = (cur.volume === null ? 0 : cur.volume) + b.volume;
      if (b.live === true) cur.live = true;
    }
    return out;
  }
  /* mergeLive(stored, rows): the live-bar rule. stored = the daily bars on hand (oldest first); rows = the exchange's daily rows
     [time, open, high, low, close, vwap, volume, count] (numbers or numeric strings), oldest first, the LAST row being the bar still forming.
     Every row later than the last stored bar is appended; a row at or before the last stored bar's time is ignored (stored data wins); the
     forming row, when it is one of the appended ones, carries live: true. Nothing is mutated.
     Returns { candles: stored + added, added: [...], forming: the appended live bar or null, usable: number of well-formed rows }. */
  function mergeLive(stored, rows) {
    var base = Array.isArray(stored) ? stored : [], lastT = base.length ? base[base.length - 1].time : -Infinity, good = [], i;
    if (Array.isArray(rows)) for (i = 0; i < rows.length; i++) {
      var r = rows[i]; if (!Array.isArray(r) || r.length < 5) continue;
      var t = Number(r[0]), o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), v = r.length > 6 ? Number(r[6]) : NaN;
      if (r[0] === null || r[1] === null || r[2] === null || r[3] === null || r[4] === null || !isNum(t) || !isNum(o) || !isNum(h) || !isNum(l) || !isNum(c)) continue;
      good.push({ time: t, open: o, high: h, low: l, close: c, volume: isNum(v) ? v : null });
    }
    good.sort(function (a, b) { return a.time - b.time; });
    var added = [], forming = null, prev = lastT;
    for (i = 0; i < good.length; i++) {
      var g = good[i]; if (!(g.time > prev)) continue;   /* same time as a stored bar (or a repeated row): ignored */
      prev = g.time;
      try { g.date = new Date(g.time * 1000).toISOString().slice(0, 10); } catch (e) {}
      if (i === good.length - 1) { g.live = true; forming = g; }
      added.push(g);
    }
    return { candles: base.concat(added), added: added, forming: forming, usable: good.length };
  }

  var api = {
    VERSION: VERSION, TSI_WEIGHTS: TSI_WEIGHTS.slice(),
    sma: sma, ema: ema, rma: rma, wma: wma, highest: highest, lowest: lowest, stochOf: stochOf, trueRange: trueRange, atr: atr, rsi: rsi, macdLine: macdLine, hullMa: hullMa, atrTrail: atrTrail,
    signalLinePro: signalLinePro, trendPro: trendPro, dynamicAtr: dynamicAtr, tsiPro: tsiPro, eriPro: eriPro, rsiPro: rsiPro, screenerArrow: screenerArrow, computeAll: computeAll, computeWindow: computeWindow, runStarts: runStarts, blockRemovedAt: blockRemovedAt, toWeekly: toWeekly, mergeLive: mergeLive
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RadarIndicators = api;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null));

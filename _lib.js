// Dipakai semua endpoint. Data: API publik Indodax (harga sama persis dengan yang Anda beli).
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; MicinRadar/1.0)' };
const MINVOL = 20e6; // volume 24 jam minimum (Rp) agar dianggap likuid
const jget = async p => { const r = await fetch('https://indodax.com' + p, { headers: UA }); if (!r.ok) throw new Error('Indodax ' + r.status + ' ' + p); return r.json(); };

async function market() {
  const [t, s, p] = await Promise.all([jget('/api/ticker_all'), jget('/api/summaries').catch(() => ({})), jget('/api/pairs').catch(() => [])]);
  const info = {}; (Array.isArray(p) ? p : []).forEach(x => { info[x.ticker_id || ''] = x; });
  const out = [];
  for (const [pair, k] of Object.entries(t.tickers || {})) {
    if (!pair.endsWith('_idr')) continue;
    const key = pair.replace('_', ''), price = +k.last, buy = +k.buy, sell = +k.sell, i = info[pair] || {};
    const p24 = +(s.prices_24h || {})[key], p7 = +(s.prices_7d || {})[key];
    out.push({
      pair, sym: (i.traded_currency_unit || pair.split('_')[0]).toUpperCase(), name: (i.description || k.name || '').replace(/\/?IDR/i, '').trim(),
      price, buy, sell, vol: +k.vol_idr || 0, ch24: p24 > 0 ? (price / p24 - 1) * 100 : null, ch7: p7 > 0 ? (price / p7 - 1) * 100 : null,
      spread: buy > 0 && sell > 0 ? (sell - buy) / sell * 100 : null, maint: +i.is_maintenance === 1 || +i.is_market_suspended === 1
    });
  }
  return out;
}

async function candles(pair, tf = '60', bars = 240) {
  const step = { '15': 900, '60': 3600, '240': 14400, '1D': 86400 }[tf] || 3600;
  const to = Math.floor(Date.now() / 1000), from = to - step * bars;
  const j = await jget(`/tradingview/history_v2?symbol=${pair.replace('_', '').toUpperCase()}&tf=${tf}&from=${from}&to=${to}`);
  const arr = Array.isArray(j) ? j : (j.data || []);
  const g = (x, ...k) => { for (const q of k) if (x[q] != null) return +x[q]; return NaN; };
  return arr.map(x => {
    const r = Array.isArray(x) ? { t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5] }
      : { t: g(x, 'Time', 'time', 't'), o: g(x, 'Open', 'open', 'o'), h: g(x, 'High', 'high', 'h'), l: g(x, 'Low', 'low', 'l'), c: g(x, 'Close', 'close', 'c'), v: g(x, 'Volume', 'volume', 'v') || 0 };
    if (r.t > 1e12) r.t = Math.floor(r.t / 1000);
    return r;
  }).filter(x => x.c > 0 && x.t > 0).sort((a, b) => a.t - b.t);
}

// ---------- indikator ----------
const ema = (a, n) => { const k = 2 / (n + 1); let e = a[0]; return a.map((x, i) => i ? (e = x * k + e * (1 - k)) : e); };
const sma = (a, n, i) => { let s = 0; for (let j = i - n + 1; j <= i; j++) s += a[j]; return s / n; };
function rsiS(c, n = 14) {
  const o = Array(c.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], u = Math.max(d, 0), w = Math.max(-d, 0);
    if (i <= n) { g += u; l += w; if (i === n) { g /= n; l /= n; o[i] = 100 - 100 / (1 + g / (l || 1e-9)); } }
    else { g = (g * (n - 1) + u) / n; l = (l * (n - 1) + w) / n; o[i] = 100 - 100 / (1 + g / (l || 1e-9)); }
  }
  return o;
}
function atrL(cs, n = 14) {
  const tr = cs.map((x, i) => i ? Math.max(x.h - x.l, Math.abs(x.h - cs[i - 1].c), Math.abs(x.l - cs[i - 1].c)) : x.h - x.l);
  let a = tr.slice(0, n).reduce((s, x) => s + x, 0) / n; for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n; return a;
}
function stoch(r) {
  const v = r.filter(x => x != null), k = [];
  for (let i = 13; i < v.length; i++) { const w = v.slice(i - 13, i + 1), lo = Math.min(...w), hi = Math.max(...w); k.push(hi > lo ? (v[i] - lo) / (hi - lo) * 100 : 50); }
  const sm3 = a => a.map((_, i) => i < 2 ? null : (a[i] + a[i - 1] + a[i - 2]) / 3).filter(x => x != null);
  const ks = sm3(k), ds = sm3(ks), L = a => a[a.length - 1], P = a => a[a.length - 2];
  return { k: L(ks), kp: P(ks), d: L(ds), dp: P(ds) };
}

// ---------- mesin skor 0-100 (hanya BUY / HOLD) ----------
function analyze(cs, tk) {
  if (cs.length < 48) return { ok: false, baru: true, signal: 'HOLD', score: 0, tradeable: false, factors: [], pens: [], hold: `Data baru ${cs.length} jam, terlalu sedikit untuk dianalisis. Pantau dulu.`, setup: 'Koin baru', ind: {} };
  const n = cs.length - 1, c = cs.map(x => x.c), h = cs.map(x => x.h), l = cs.map(x => x.l), v = cs.map(x => x.v), o = cs.map(x => x.o);
  const P = tk.sell > 0 ? tk.sell : c[n], A = atrL(cs), atrPct = A / P * 100;
  const e20 = ema(c, 20), e50 = ema(c, 50), e200 = ema(c, 200);
  const R = rsiS(c), r = R[n], r3 = R[n - 3];
  const e12 = ema(c, 12), e26 = ema(c, 26), ml = e12.map((x, i) => x - e26[i]), sg = ema(ml, 9), H = ml.map((x, i) => x - sg[i]);
  const st = stoch(R);
  const bb = i => { const m = sma(c, 20, i); let s = 0; for (let j = i - 19; j <= i; j++) s += (c[j] - m) ** 2; const sd = Math.sqrt(s / 20); return { m, up: m + 2 * sd, lo: m - 2 * sd, bw: 4 * sd / m }; };
  const B = bb(n), pb = (c[n] - B.lo) / (B.up - B.lo || 1);
  const bws = []; for (let i = Math.max(19, n - 80); i < n; i++) bws.push(bb(i).bw);
  const squeeze = bws.length > 20 && bws[bws.length - 1] <= [...bws].sort((a, b) => a - b)[Math.floor(bws.length * .25)];
  const obv = [0]; for (let i = 1; i <= n; i++) obv.push(obv[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0));
  const obvE = ema(obv, 20);
  const avg = (a, s, e) => { let t = 0; for (let i = s; i <= e; i++) t += a[i]; return t / (e - s + 1); };
  const vr = avg(v, n - 2, n) / (avg(v, n - 22, n - 3) || 1e-9);
  const hh20 = Math.max(...h.slice(n - 20, n)), swingLow = Math.min(...l.slice(-8));
  const c4 = []; for (let i = n; i >= 0; i -= 4) c4.unshift(c[i]);
  const h4 = c4.length >= 25 && ema(c4, 10)[c4.length - 1] > ema(c4, 20)[c4.length - 1];

  const factors = [], pens = []; let score = 0;
  const add = (k, p, m, t) => { factors.push({ k, p, m, t }); score += p; };
  // 1 Tren (20)
  let t = 0; const tn = [];
  if (e20[n] > e50[n]) { t += 8; tn.push('EMA20 di atas EMA50'); } if (c[n] > e20[n]) { t += 4; tn.push('harga di atas EMA20'); }
  if (e50[n] > e50[n - 10]) { t += 4; tn.push('EMA50 naik'); } if (h4) { t += 4; tn.push('tren 4 jam naik'); }
  add('Tren', t, 20, tn.join(', ') || 'tren lemah / turun');
  // 2 RSI (15)
  let m = 0, mn = `RSI ${r.toFixed(0)} lemah dan turun`;
  if (r >= 45 && r <= 65 && r > r3) { m = 15; mn = `RSI ${r.toFixed(0)} sehat dan naik`; }
  else if (r < 30 && r > r3) { m = 12; mn = `RSI ${r.toFixed(0)} oversold, mulai berbalik naik`; }
  else if (r < 45 && r > r3) { m = 10; mn = `RSI ${r.toFixed(0)} bangkit dari zona lemah`; }
  else if (r > 65 && r <= 75) { m = 6; mn = `RSI ${r.toFixed(0)} kuat tapi mulai panas`; }
  else if (r > 75) { m = 0; mn = `RSI ${r.toFixed(0)} overbought`; pens.push({ k: 'RSI overbought', p: -5 }); score -= 5; }
  add('RSI(14)', m, 15, mn);
  // 3 MACD (15)
  const fresh = H[n] > 0 && (H[n - 1] <= 0 || H[n - 2] <= 0 || H[n - 3] <= 0);
  add('MACD', fresh ? 15 : H[n] > 0 && H[n] > H[n - 1] ? 10 : H[n] < 0 && H[n] > H[n - 1] ? 4 : 0, 15, fresh ? 'baru cross naik' : H[n] > 0 && H[n] > H[n - 1] ? 'positif dan menguat' : H[n] < 0 && H[n] > H[n - 1] ? 'negatif tapi membaik' : 'negatif / melemah');
  // 4 StochRSI (8)
  const sCross = st.k > st.d && st.kp <= st.dp;
  add('StochRSI', sCross && st.kp < 30 ? 8 : sCross ? 5 : st.k > st.d ? 3 : 0, 8, sCross ? (st.kp < 30 ? 'cross naik dari area oversold' : 'baru cross naik') : st.k > st.d ? 'K di atas D' : 'K di bawah D');
  // 5 Bollinger (12)
  const brk = c[n] > B.up && squeeze;
  add('Bollinger', brk ? 12 : pb < .1 && r > r3 ? 8 : pb >= .5 && pb <= .9 ? 6 : 0, 12, brk ? 'breakout setelah squeeze' : pb < .1 && r > r3 ? 'mantul dari batas bawah' : pb >= .5 && pb <= .9 ? 'di zona atas, momentum' : 'posisi netral/lemah');
  // 6 Volume (15)
  const upc = c[n] > o[n]; let vs = 0; const vn = [];
  if (vr >= 1.8 && upc) { vs += 10; vn.push(`volume ${vr.toFixed(1)}x lonjakan + candle hijau`); } else if (vr >= 1.2 && upc) { vs += 5; vn.push('volume naik'); }
  if (obv[n] > obvE[n]) { vs += 5; vn.push('OBV menguat'); }
  add('Volume', vs, 15, vn.join(', ') || 'volume biasa / lemah');
  // 7 Struktur (10)
  const bo = c[n] > hh20, hl = Math.min(...l.slice(-6)) > Math.min(...l.slice(-16, -6));
  add('Struktur', (bo ? 10 : 0) + (hl ? 5 : 0), 10, [bo ? 'tembus high 20 jam' : '', hl ? 'higher low' : ''].filter(Boolean).join(', ') || 'belum ada breakout');
  score = Math.min(score, 100);
  // level
  const entryHi = P, entryLo = P - .4 * A, stop = Math.min(swingLow, entryLo - 1.5 * A) - .1 * A, risk = P - stop, stopPct = risk / P * 100;
  const tp1 = P + 1.5 * risk, tp2 = P + 3 * risk, tp1Pct = (tp1 / P - 1) * 100, tp2Pct = (tp2 / P - 1) * 100;
  // penalti
  const pen = (k, p) => { pens.push({ k, p }); score += p; };
  if (tk.spread != null && tk.spread > 4) pen(`Spread ${tk.spread.toFixed(1)}% sangat lebar`, -20); else if (tk.spread != null && tk.spread > 2) pen(`Spread ${tk.spread.toFixed(1)}% lebar`, -10);
  if (tk.vol < MINVOL) pen('Volume 24 jam tipis (susah jual)', -10);
  if (atrPct < .6) pen('Pergerakan terlalu sepi', -8);
  const ch24 = tk.ch24 != null ? tk.ch24 : (n >= 24 ? (c[n] / c[n - 24] - 1) * 100 : 0);
  if (ch24 > 40) pen(`Sudah naik ${ch24.toFixed(0)}% / 24 jam (rawan beli di pucuk)`, -15);
  if ((P - e20[n]) / A > 3.5) pen('Harga terlalu jauh dari EMA20', -8);
  if (stopPct > 12) pen(`Stop loss lebar (${stopPct.toFixed(0)}%)`, -10);
  if (cs.length >= 200 && c[n] < e200[n] && e20[n] < e50[n]) pen('Di bawah EMA200 dan tren turun', -10);
  score = Math.max(0, Math.round(score));
  const tradeable = !(tk.spread != null && tk.spread > 6) && tk.vol >= MINVOL / 2;
  const signal = !tradeable ? 'HOLD' : score >= 70 ? 'STRONG BUY' : score >= 55 ? 'BUY' : 'HOLD';
  const setup = bo || brk ? 'Breakout' : e20[n] > e50[n] && Math.abs(P - e20[n]) < .6 * A ? 'Pullback ke EMA20' : r < 45 && r > r3 ? 'Rebound / reversal' : e20[n] > e50[n] ? 'Ikut tren naik' : 'Belum ada setup';
  let hold = '';
  if (signal === 'HOLD') hold = !tradeable ? 'Likuiditas buruk, susah jual kembali. Lewati.' : r > 70 ? `Harga sudah panas. Tunggu turun ke sekitar ${e20[n].toPrecision(4)} (EMA20).` : e20[n] < e50[n] ? `Tren masih turun. Pertimbangkan beli bila tembus ${hh20.toPrecision(4)} disertai volume.` : `Tunggu konfirmasi: tembus ${hh20.toPrecision(4)} dengan volume atau MACD cross naik.`;
  return {
    ok: true, score, signal, setup, tradeable, baru: cs.length < 200, entryLo, entryHi, stop, stopPct, tp1, tp2, tp1Pct, tp2Pct, hold,
    factors, pens, ind: { rsi: r, macdH: H[n], e20: e20[n], e50: e50[n], atr: A, atrPct, bbPct: pb, volRatio: vr, spread: tk.spread, ch24 },
    exit: { bear: e20[n] < e50[n] && H[n] < 0 && c[n] < e20[n] }
  };
}

// ---------- berita ----------
const dec = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
async function news(q) {
  const r = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:7d')}&hl=id&gl=ID&ceid=ID:id`, { headers: UA });
  if (!r.ok) throw new Error('Berita gagal ' + r.status);
  const x = await r.text();
  return [...x.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 12).map(m => {
    const g = k => { const z = m[1].match(new RegExp(`<${k}[^>]*>([\\s\\S]*?)</${k}>`)); return z ? dec(z[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()) : ''; };
    return { title: g('title'), link: g('link'), source: g('source'), date: g('pubDate') };
  });
}

module.exports = { market, candles, analyze, news, jget, MINVOL };

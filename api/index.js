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
  const entryHi = P, entryLo = P - .4 * A, stop = Math.max(Math.min(swingLow, entryLo - 1.5 * A) - .1 * A, P * .8), risk = P - stop, stopPct = risk / P * 100;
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
  // filter RSI + risiko
  const rsiSehat = r >= 40 && r <= 65 && r > r3;
  const risiko = r > 68 ? `RSI ${r.toFixed(0)} terlalu panas` : r < 40 && r <= r3 ? `RSI ${r.toFixed(0)} masih turun` : stopPct > 15 ? `jarak stop ${stopPct.toFixed(0)}% terlalu lebar` : ch24 > 30 ? `sudah naik ${ch24.toFixed(0)}% dalam 24 jam` : tk.spread != null && tk.spread > 3 ? `spread ${tk.spread.toFixed(1)}% terlalu lebar` : '';
  const signal = !tradeable || risiko ? 'HOLD' : score >= 70 ? 'STRONG BUY' : score >= 55 || (score >= 50 && rsiSehat) ? 'BUY' : 'HOLD';
  const setup = bo || brk ? 'Breakout' : e20[n] > e50[n] && Math.abs(P - e20[n]) < .6 * A ? 'Pullback ke EMA20' : r < 45 && r > r3 ? 'Rebound / reversal' : e20[n] > e50[n] ? 'Ikut tren naik' : 'Belum ada setup';
  let hold = '';
  if (signal === 'HOLD') hold = !tradeable ? 'Likuiditas buruk, susah jual kembali. Lewati.' : r > 70 ? `Harga sudah panas. Tunggu turun ke sekitar ${e20[n].toPrecision(4)} (EMA20).` : e20[n] < e50[n] ? `Tren masih turun. Pertimbangkan beli bila tembus ${hh20.toPrecision(4)} disertai volume.` : `Tunggu konfirmasi: tembus ${hh20.toPrecision(4)} dengan volume atau MACD cross naik.`;
  if (signal === 'HOLD' && tradeable && risiko) hold = `Jangan beli dulu: ${risiko}.`;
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

// ---------- Server: 1 file untuk semuanya ----------
// Vercel: simpan sebagai api/index.js lalu buka https://NAMA-ANDA.vercel.app/api
// Lokal : node index.js  lalu buka http://localhost:3000
const HTML = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#080d14">
<title>CUANEX · Crypto Radar</title>
<link rel="icon" type="image/svg+xml" href="/api?r=logo">
<link rel="apple-touch-icon" sizes="180x180" href="/api?r=icon">
<meta name="apple-mobile-web-app-title" content="CUANEX">
<script src="https://unpkg.com/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js"></script>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap">
<style>
:root{color-scheme:dark;--bg:#080d14;--card:#101824;--in:#0a111b;--line:#1e2a3a;--tx:#eaf1f8;--mut:#8796aa;--up:#34d399;--dn:#fb7185;--warn:#fbbf24;--ac:#22d3ee;--grad:linear-gradient(135deg,#4ade80,#22d3ee)}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.5 'Plus Jakarta Sans',system-ui,sans-serif;font-variant-numeric:tabular-nums;padding-bottom:calc(96px + env(safe-area-inset-bottom))}
header{position:sticky;top:0;z-index:10;background:rgba(8,13,20,.82);backdrop-filter:blur(14px);border-bottom:1px solid var(--line);padding:calc(10px + env(safe-area-inset-top)) max(16px,calc(50% - 544px)) 10px;display:flex;gap:12px;align-items:center;justify-content:space-between}
.brand{display:flex;gap:10px;align-items:center;font-size:19px;font-weight:800;letter-spacing:.3px}.brand small{display:block;font-size:11px;font-weight:500;color:var(--mut);letter-spacing:0}
.modal{width:160px}.modal label{font-size:11px;color:var(--mut)}
input,button{font:inherit;color:var(--tx);background:var(--in);border:1px solid var(--line);border-radius:10px;padding:9px 13px}
input{width:100%}button{cursor:pointer;font-weight:600;transition:border-color .15s,background .15s}button:hover{border-color:var(--ac)}
:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
button.on{background:var(--grad);border-color:transparent;color:#04131a}
.wrap{max-width:1120px;margin:0 auto;padding:16px;display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-content:start}
.card{min-width:0;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px}
.hero{display:grid;gap:8px}.hero h1{margin:0;font-size:24px;line-height:1.2}
#picks{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}
.pick{cursor:pointer}.pick:hover{border-color:var(--ac)}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.sp{justify-content:space-between;flex-wrap:nowrap}
.mut{color:var(--mut)}.up{color:var(--up)}.dn{color:var(--dn)}.big{font-size:21px;font-weight:800}
.badge{font-weight:800;padding:5px 11px;border-radius:99px;font-size:11px;white-space:nowrap}
.SB{background:var(--grad);color:#04131a}.BUY{background:#123b2d;color:var(--up)}.HOLD{background:#1d2838;color:#b6c3d4}.JUAL{background:var(--dn);color:#22050a}.TP{background:var(--warn);color:#211600}.WARN{background:#4a3008;color:var(--warn)}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:12px}
.cell{background:var(--in);border-radius:12px;padding:9px 11px}.cell span{display:block;font-size:11px;color:var(--mut)}.cell b{font-size:14px}
.alloc{margin-top:12px;padding:11px 13px;border-radius:12px;background:#0c2622;border:1px solid #17493c}
.coin{display:grid;grid-template-columns:minmax(0,1fr) auto 92px;gap:12px;align-items:center;padding:12px 8px;border-bottom:1px solid var(--line);border-radius:8px;cursor:pointer}
#watch .coin{grid-template-columns:minmax(0,1fr) auto}.coin .badge,.coin>span{justify-self:end}
.coin:hover{background:#152032}.coin:last-of-type{border-bottom:0}.coin small{color:var(--mut)}.coin small.up{color:var(--up)}.coin small.dn{color:var(--dn)}
.bar{height:5px;background:#1d2838;border-radius:9px;overflow:hidden;margin:8px 0 4px}.bar i{display:block;height:100%;background:var(--grad)}
.f{padding:9px 0;border-bottom:1px solid var(--line)}.f:last-child{border:0}
.seg{margin-top:10px;flex-wrap:nowrap;overflow-x:auto}.seg button{white-space:nowrap}
#chart{height:320px}
nav{position:fixed;bottom:calc(12px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:min(440px,calc(100% - 24px));display:flex;gap:4px;padding:6px;background:rgba(16,24,36,.92);backdrop-filter:blur(14px);border:1px solid var(--line);border-radius:20px;z-index:10}
nav button{flex:1;border:0;background:none;padding:7px 0;font-size:12px;color:var(--mut)}nav button.on{background:#17303c;color:var(--ac)}
nav svg{display:block;margin:0 auto 2px;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
[hidden]{display:none!important}
details summary{cursor:pointer;color:var(--ac)}
.tag{font-size:11px;padding:2px 8px;border-radius:99px;margin-right:8px}.pos{background:#123b2d}.neg{background:#4c1622}.neu{background:#1d2838}
a{color:#8be4f5;text-decoration:none}a:hover{text-decoration:underline}ul{list-style:none;margin:0;padding:0}li.n{padding:11px 0;border-bottom:1px solid var(--line)}li.n:last-child{border:0}
@media(min-width:800px){#chart{height:420px}#v-det{grid-template-columns:minmax(0,3fr) minmax(0,2fr)}#v-det>:first-child{grid-column:1/-1}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<header>
  <div class="brand"><img src="/api?r=logo" width="38" height="38" alt=""><div>CUANEX<small>Crypto radar Indodax</small></div></div>
  <div class="modal"><label for="budget">Modal (Rp)</label><input id="budget" inputmode="numeric" onchange="setBudget(this.value)"></div>
</header>
<div class="wrap">
  <section id="v-rek" class="wrap">
    <div class="card hero"><div class="row sp"><h1>Rekomendasi beli</h1><button onclick="runScan(true)">Pindai ulang</button></div>
      <div class="mut" id="rekinfo">Memindai…</div>
      <details style="margin-top:6px"><summary>Cara kerja pemindai</summary>
        <div class="mut" style="margin-top:6px">1) Ambil seluruh koin IDR di Indodax. 2) Buang yang sedang maintenance. 3) Pilih kandidat likuid dengan volume terbesar dan momentum 24 jam / 7 hari terkuat. 4) Tiap kandidat dianalisis dari 240 candle 1 jam dengan 7 faktor: Tren (EMA20/50, tren 4 jam), RSI, MACD, StochRSI, Bollinger (squeeze/breakout), Volume + OBV, dan Struktur harga (breakout, higher low). 5) Dikurangi penalti: spread lebar, volume tipis, sudah pump &gt;40%, terlalu jauh dari EMA20, stop loss terlalu lebar. 6) Skor 0-100: ≥70 STRONG BUY, ≥55 BUY (atau ≥50 bila RSI 40–65 dan naik), selain itu HOLD. BUY ditahan bila RSI di atas 68, RSI lemah dan masih turun, jarak stop di atas 15%, naik di atas 30% sehari, atau spread di atas 3%. Stop loss maksimal 20%. Koin lain tetap tampil di tab Pasar dan dianalisis saat dibuka.</div></details></div>
    <div id="picks"></div>
    <div class="card" id="watch" hidden></div>
  </section>

  <section id="v-pasar" hidden class="wrap">
    <div class="card"><input id="q" placeholder="Cari koin (opsional): PEPE, DOGE…" oninput="drawMarket(true)">
      <div class="row seg"><button id="g-buy" class="on" onclick="setG('buy')">BUY</button><button id="g-siap" onclick="setG('siap')">Siap-siap</button><button id="g-hold" onclick="setG('hold')">HOLD</button><button id="g-all" onclick="setG('all')">Semua</button></div>
      <div class="row seg"><button id="s-vol" class="on" onclick="sortM('vol')">Volume</button><button id="s-ch24" onclick="sortM('ch24')">Naik 24j</button><button id="s-ch7" onclick="sortM('ch7')">Naik 7h</button><button id="s-score" onclick="sortM('score')">Skor</button></div>
      <div class="mut" id="minfo" style="margin-top:6px"></div></div>
    <div class="card" id="mlist"></div>
  </section>

  <section id="v-port" hidden class="wrap">
    <div class="card"><div class="row sp"><b>💼 Posisi saya di Indodax</b><button onclick="askNotif()">🔔 Aktifkan alarm</button></div>
      <div class="mut">Catat koin yang Anda beli. Web memantau harga dan memberi tahu kapan harus jual manual di Indodax. Biarkan halaman ini terbuka.</div></div>
    <div id="plist" class="wrap" style="padding:0"></div>
  </section>

  <section id="v-perf" hidden class="wrap">
    <div class="card"><h1 style="margin:0;font-size:22px">Performa</h1><div class="mut">Dihitung dari transaksi yang Anda catat di web ini, setelah perkiraan biaya.</div><div id="pstat"></div></div>
    <div class="card"><b>Grafik untung/rugi per hari (Rp)</b><div id="pchart" style="height:260px;margin-top:8px"></div></div>
    <div class="card"><b>Riwayat jual</b><div id="phist"></div></div>
  </section>

  <section id="v-det" hidden class="wrap">
    <div class="card"><div class="row sp"><button onclick="back()">← Kembali</button><span class="mut" id="dupd"></span></div>
      <div class="row sp" style="margin-top:8px"><div><b class="big" id="dname"></b><div><span class="big" id="dprice"></span> <b id="dch"></b></div></div><span id="dbadge" class="badge"></span></div></div>
    <div class="card" id="dpos" hidden></div>
    <div class="card" id="dsig"></div>
    <div class="card"><div class="row" id="tfs"></div><div id="chart" style="margin-top:8px"></div></div>
    <div class="card"><b>Rincian skor</b><div id="dfac"></div></div>
    <div class="card"><b>Berita</b><div id="dnews" style="margin-top:6px"></div></div>
  </section>
</div>
<nav>
  <button id="n-rek" class="on" onclick="show('rek')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 10-13h-7z"/></svg>Rekomendasi</button>
  <button id="n-pasar" onclick="show('pasar')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M12 20V4M20 20v-7"/></svg>Pasar</button>
  <button id="n-port" onclick="show('port')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h18v12H3zM8 8V4h8v4"/></svg>Portofolio</button>
  <button id="n-perf" onclick="show('perf')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3v18h18M7 15l4-4 3 3 6-7"/></svg>Performa</button>
</nav>

<script>
const $ = id => document.getElementById(id);
const FEE = .005; // perkiraan biaya Indodax per sisi (cek biaya akun Anda)
const rp = n => n == null || !isFinite(n) ? '–' : n >= 100 ? Math.round(n).toLocaleString('id-ID') : n >= 1 ? n.toFixed(2) : n.toPrecision(3);
const Rp = n => 'Rp ' + rp(n);
const pc = (n, d = 1) => n == null || !isFinite(n) ? '–' : (n > 0 ? '+' : '') + n.toFixed(d) + '%';
const cl = n => n >= 0 ? 'up' : 'dn';
const api = async u => { const r = await fetch(u); let j; try { j = await r.json(); } catch (e) { throw new Error('Server error ' + r.status); } if (j.error) throw new Error(j.error); return j; };
let budget = +localStorage.getItem('budget') || 200000, S = [], M = [], sortKey = 'vol', cur = null, tf = '60', view = 'rek', prev = 'rek', chart, cs, l20, l50, lines = [], shown = 100, P = {}, lastSt = {};
$('budget').value = budget.toLocaleString('id-ID');
const setBudget = v => { budget = +String(v).replace(/\\D/g, '') || 200000; localStorage.setItem('budget', budget); $('budget').value = budget.toLocaleString('id-ID'); drawRek(); };
const SA = () => Object.fromEntries(S.map(x => [x.pair, x]));

function show(v) {
  prev = view === 'det' ? prev : view; view = v;
  ['rek', 'pasar', 'port', 'perf', 'det'].forEach(k => $('v-' + k).hidden = k !== v);
  ['rek', 'pasar', 'port', 'perf'].forEach(k => $('n-' + k).classList.toggle('on', k === v));
  if (v === 'pasar') drawMarket(); if (v === 'port') pollPos(); if (v === 'perf') drawPerf(); window.scrollTo(0, 0);
}
const back = () => { show(prev); };

// ---------- Rekomendasi ----------
async function runScan(force) {
  $('rekinfo').textContent = 'Memindai koin Indodax… (±10-20 detik)';
  try { const d = await api('/api?r=scan&limit=80' + (force ? '&t=' + Date.now() : '')); S = d.results; $('rekinfo').textContent = \`\${d.total} koin di Indodax · \${d.scanned} kandidat dianalisis · \${new Date(d.t).toLocaleTimeString('id-ID')}\`; drawRek(); if (view === 'pasar') drawMarket(); if (view === 'port') drawPort(); }
  catch (e) { $('rekinfo').innerHTML = \`<span class="dn">\${e.message}</span>\`; }
}
function allocate(picks) {
  const use = budget * .95, w = picks.map(p => Math.max(1, p.a.score - 50)), tw = w.reduce((s, x) => s + x, 0);
  return picks.map((p, i) => {
    const sp = p.a.stopPct / 100; let size = Math.min(use * w[i] / tw, budget * .06 / sp); size = Math.floor(size / 1000) * 1000;
    return { ...p, size, qty: size * (1 - FEE) / p.a.entryHi, loss: size * sp };
  }).filter(x => x.size >= 20000);
}
const lv = (k, v, c) => \`<div class="cell"><span>\${k}</span><b class="\${c || ''}">\${v}</b></div>\`;
function drawRek() {
  const buys = S.filter(x => x.a.ok && x.a.tradeable && x.a.signal !== 'HOLD').slice(0, 3), al = allocate(buys);
  $('picks').innerHTML = buys.length ? al.map((p, i) => {
    const a = p.a;
    return \`<div class="card pick" role="button" tabindex="0" onclick="openCoin('\${p.pair}')"><div class="row sp"><div><b class="big">#\${i + 1} \${p.sym}</b> <span class="mut">\${p.name}</span><div class="mut">\${a.setup}\${a.baru ? ' · 🆕 koin baru' : ''}</div></div><span class="badge \${a.signal === 'STRONG BUY' ? 'SB' : 'BUY'}">\${a.signal}</span></div>
      <div class="bar"><i style="width:\${a.score}%"></i></div><div class="mut">Skor \${a.score}/100 · 24j <span class="\${cl(p.ch24)}">\${pc(p.ch24)}</span></div>
      <div class="grid">\${lv('Beli (limit)', rp(a.entryLo) + ' – ' + rp(a.entryHi))}\${lv('Stop loss', rp(a.stop) + ' (−' + a.stopPct.toFixed(1) + '%)', 'dn')}\${lv('Target 1', rp(a.tp1) + ' (' + pc(a.tp1Pct) + ')', 'up')}\${lv('Target 2', rp(a.tp2) + ' (' + pc(a.tp2Pct) + ')', 'up')}</div>
      <div class="alloc">💰 Beli <b>\${Rp(p.size)}</b> ≈ \${rp(p.qty)} \${p.sym}<br><small class="mut">Rugi maksimal jika kena stop loss ± \${Rp(p.loss)}</small></div></div>\`;
  }).join('') : \`<div class="card"><b>Belum ada sinyal BUY yang kuat saat ini.</b><div class="mut">Lebih baik menunggu daripada memaksa masuk. Pantau koin skor tertinggi di bawah.</div></div>\`;
  const w = S.filter(x => x.a.ok && !buys.includes(x)).slice(0, 6);
  $('watch').hidden = !w.length;
  $('watch').innerHTML = '<b>👀 Pantauan (HOLD, skor tertinggi)</b>' + w.map(x => \`<div class="coin" role="button" tabindex="0" onclick="openCoin('\${x.pair}')"><div><b>\${x.sym}</b> <small>\${x.a.setup}</small><div class="bar" style="max-width:140px"><i style="width:\${x.a.score}%"></i></div></div><div style="text-align:right">\${rp(x.price)}<br><small>skor \${x.a.score}</small></div></div>\`).join('');
}

// ---------- Sinyal cepat: BUY & Siap-siap tiap 15 detik ----------
let rot = 0, quickBusy = false;
async function quickScan() {
  const top = S.filter(x => groupOf(x) !== 'hold');
  if (quickBusy || !top.length) return;
  quickBusy = true;
  const pairs = Array.from({ length: Math.min(10, top.length) }, (_, i) => top[(rot + i) % top.length].pair);
  rot = (rot + pairs.length) % top.length;
  try {
    const d = await api('/api?r=scan&pairs=' + pairs.join(',')), baru = Object.fromEntries(d.results.map(x => [x.pair, x]));
    S = S.map(x => baru[x.pair] || x).sort((a, b) => b.a.score - a.a.score);
    drawRek(); if (view === 'pasar') drawMarket();
  } catch (e) {} finally { quickBusy = false; }
}

// ---------- Pasar (semua koin) ----------
let grp = 'buy';
// pengelompokan tampilan saja; ambang BUY tetap skor 55
const groupOf = x => !x || !x.a.ok ? 'hold' : x.a.signal !== 'HOLD' ? 'buy' : x.a.tradeable && x.a.score >= 45 ? 'siap' : 'hold';
function setG(k) { grp = k; shown = 100; ['buy', 'siap', 'hold', 'all'].forEach(x => $('g-' + x).classList.toggle('on', x === k)); drawMarket(); }
async function loadMarket() { try { M = (await api('/api?r=market')).coins; if (view === 'pasar') drawMarket(); } catch (e) { $('minfo').textContent = e.message; } }
function sortM(k) { sortKey = k; shown = 100; ['vol', 'ch24', 'ch7', 'score'].forEach(x => $('s-' + x).classList.toggle('on', x === k)); drawMarket(); }
function drawMarket(reset) {
  if (reset) shown = 100; const t = $('q').value.trim().toLowerCase(), sa = SA();
  const sc = c => sa[c.pair] ? sa[c.pair].a.score : -1;
  let L = M.filter(c => !c.maint && (!t || c.sym.toLowerCase().includes(t) || c.name.toLowerCase().includes(t)));
  const n = { buy: 0, siap: 0, hold: 0, all: L.length }; L.forEach(c => n[groupOf(sa[c.pair])]++);
  [['buy', 'BUY'], ['siap', 'Siap-siap'], ['hold', 'HOLD'], ['all', 'Semua']].forEach(([k, l]) => $('g-' + k).textContent = l + ' ' + n[k]);
  if (!t && grp !== 'all') L = L.filter(c => groupOf(sa[c.pair]) === grp);
  L.sort((a, b) => sortKey === 'score' ? sc(b) - sc(a) : ((b[sortKey] ?? -1e9) - (a[sortKey] ?? -1e9)));
  $('minfo').textContent = !S.length ? 'Sedang memindai sinyal…' : \`\${L.length} koin · \${!t && grp === 'siap' ? 'belum memenuhi syarat beli' : 'harga dari Indodax'}\`;
  $('mlist').innerHTML = !L.length ? '<div class="mut">Belum ada koin di kelompok ini.</div>' : L.slice(0, shown).map(c => {
    const s = sa[c.pair], b = s && s.a.ok ? \`<span class="badge \${s.a.signal === 'STRONG BUY' ? 'SB' : s.a.signal}">\${groupOf(s) === 'siap' ? 'SIAP-SIAP' : s.a.signal}</span>\` : '<span class="mut">–</span>';
    return \`<div class="coin" role="button" tabindex="0" onclick="openCoin('\${c.pair}')"><div><b>\${c.sym}</b> <small>\${c.name}</small><br><small>Vol \${(c.vol / 1e6).toFixed(0)} jt</small></div><div style="text-align:right">\${rp(c.price)}<br><small class="\${cl(c.ch24)}">\${pc(c.ch24)}</small></div>\${b}</div>\`;
  }).join('') + (L.length > shown ? \`<button style="width:100%;margin-top:8px" onclick="shown+=100;drawMarket()">Tampilkan 100 lagi (\${L.length - shown} sisa)</button>\` : '');
}

// ---------- Detail ----------
const ema = (a, n) => { const k = 2 / (n + 1); let e = a[0]; return a.map((x, i) => i ? (e = x * k + e * (1 - k)) : e); };
async function openCoin(pair) { cur = pair; show('det'); drawDpos(); liveHarga(); $('dname').textContent = pair.split('_')[0].toUpperCase(); $('dnews').innerHTML = '<span class="mut">Memuat…</span>'; await loadDet(true); loadNews(); }
function tfBar() { $('tfs').innerHTML = [['15', '15m'], ['60', '1j'], ['240', '4j'], ['1D', '1H']].map(([k, l]) => \`<button class="\${k === tf ? 'on' : ''}" onclick="tf='\${k}';loadDet(true)">\${l}</button>\`).join(''); }
async function loadDet(fit) {
  if (!cur) return; tfBar();
  try {
    const d = await api(\`/api?r=coin&pair=\${cur}&tf=\${tf}\`), a = d.a;
    $('dname').textContent = \`\${d.sym} · \${d.name}\`; $('dprice').textContent = 'Rp ' + rp(d.price);
    $('dch').innerHTML = \`<span class="\${cl(d.ch24)}">\${pc(d.ch24)}</span>\`; $('dupd').textContent = 'Spread ' + (d.spread != null ? d.spread.toFixed(2) + '%' : '–') + ' · ' + new Date().toLocaleTimeString('id-ID');
    const bd = $('dbadge'); bd.textContent = a.signal; bd.className = 'badge ' + (a.signal === 'STRONG BUY' ? 'SB' : a.signal);
    if (!a.ok) { $('dsig').innerHTML = \`<b>HOLD</b><div class="mut">\${a.hold}</div>\`; $('dfac').innerHTML = ''; }
    else {
      const one = allocate([{ a, pair: d.pair, sym: d.sym, score: a.score }])[0];
      const alloc = a.signal !== 'HOLD' ? (one ? \`<div class="alloc">💰 Dengan modal \${Rp(budget)}: beli <b>\${Rp(one.size)}</b> ≈ \${rp(one.qty)} \${d.sym}<br><small class="mut">Rugi maksimal jika kena stop loss ± \${Rp(one.loss)}</small></div>\` : '<div class="mut">Modal terlalu kecil untuk ukuran posisi aman.</div>') : \`<div class="mut" style="margin-top:8px">💡 \${a.hold}</div>\`;
      const keep = !fit && $('pb') ? [$('pb').value, $('pr').value] : null;
      $('dsig').innerHTML = \`<div class="row sp"><b>\${a.setup}\${a.baru ? ' · 🆕 koin baru (riwayat pendek)' : ''}</b><span class="mut">Skor \${a.score}/100</span></div><div class="bar"><i style="width:\${a.score}%"></i></div>
        <div class="grid">\${lv('Beli (limit)', rp(a.entryLo) + ' – ' + rp(a.entryHi))}\${lv('Stop loss', rp(a.stop) + ' (−' + a.stopPct.toFixed(1) + '%)', 'dn')}\${lv('Target 1', rp(a.tp1) + ' (' + pc(a.tp1Pct) + ')', 'up')}\${lv('Target 2', rp(a.tp2) + ' (' + pc(a.tp2Pct) + ')', 'up')}\${lv('RSI', a.ind.rsi.toFixed(0))}\${lv('ATR', a.ind.atrPct.toFixed(1) + '%')}\${lv('Volume vs rata2', a.ind.volRatio.toFixed(1) + 'x')}\${lv('Bersih T1 (−biaya)', pc(a.tp1Pct - FEE * 200))}</div>\${alloc}
        <div class="grid"><div><span class="mut">Harga beli (ikut pasar, bisa diubah)</span><input id="pb" inputmode="decimal" value="\${d.sell > 0 ? d.sell : d.price}"></div><div><span class="mut">Uang dipakai (Rp)</span><input id="pr" inputmode="numeric" value="200000"></div></div><button class="on" style="width:100%;margin-top:8px" onclick="addPos(\${a.stop},\${a.tp1})">Buy \${d.sym} (catat)</button>\`;
      if (keep) { $('pb').value = keep[0]; $('pr').value = keep[1]; }
      $('dfac').innerHTML = a.factors.map(f => \`<div class="f"><div class="row sp"><span>\${f.k}</span><b>\${f.p}/\${f.m}</b></div><div class="bar"><i style="width:\${f.p / f.m * 100}%"></i></div><small class="mut">\${f.t}</small></div>\`).join('') + a.pens.map(p => \`<div class="f"><div class="row sp"><span class="dn">⚠ \${p.k}</span><b class="dn">\${p.p}</b></div></div>\`).join('');
    }
    drawChart(d, a, fit);
  } catch (e) { $('dsig').innerHTML = \`<span class="dn">\${e.message}</span>\`; }
}
function drawChart(d, a, fit) {
  if (!chart) {
    chart = LightweightCharts.createChart($('chart'), { layout: { background: { color: '#101824' }, textColor: '#8b98a5' }, grid: { vertLines: { color: '#182333' }, horzLines: { color: '#182333' } }, timeScale: { timeVisible: true, borderColor: '#1e2a3a' }, rightPriceScale: { borderColor: '#1e2a3a' }, autoSize: true });
    cs = chart.addCandlestickSeries({ upColor: '#34d399', downColor: '#fb7185', borderVisible: false, wickUpColor: '#34d399', wickDownColor: '#fb7185' });
    l20 = chart.addLineSeries({ color: '#22d3ee', lineWidth: 1, priceLineVisible: false }); l50 = chart.addLineSeries({ color: '#f59e0b', lineWidth: 1, priceLineVisible: false });
  }
  const off = 25200, c = d.candles, cl = c.map(x => x.c), e20 = ema(cl, 20), e50 = ema(cl, 50), pr = d.price < 1 ? 6 : d.price < 100 ? 3 : 0;
  cs.applyOptions({ priceFormat: { type: 'price', precision: pr, minMove: Math.pow(10, -pr) } });
  cs.setData(c.map(x => ({ time: x.t + off, open: x.o, high: x.h, low: x.l, close: x.c })));
  l20.setData(c.map((x, i) => ({ time: x.t + off, value: e20[i] }))); l50.setData(c.map((x, i) => ({ time: x.t + off, value: e50[i] })));
  lines.forEach(x => cs.removePriceLine(x)); lines = [];
  if (a.ok && a.signal !== 'HOLD') [[a.entryHi, '#22d3ee', 'Beli'], [a.stop, '#fb7185', 'Stop'], [a.tp1, '#34d399', 'T1'], [a.tp2, '#16a34a', 'T2']].forEach(([p, col, t]) => lines.push(cs.createPriceLine({ price: p, color: col, lineWidth: 1, lineStyle: 2, title: t })));
  if (fit) chart.timeScale().fitContent();
}
const POS = ['listing', 'partnership', 'upgrade', 'burn', 'rally', 'surge', 'ath', 'adopsi', 'etf', 'naik', 'melonjak', 'bullish', 'integrasi', 'meluncur'], NEG = ['hack', 'exploit', 'delist', 'lawsuit', 'gugatan', 'rug', 'scam', 'penipuan', 'ban', 'larangan', 'crash', 'dump', 'bearish', 'turun', 'anjlok', 'bobol', 'sec '];
const senti = t => { t = t.toLowerCase() + ' '; let s = 0; POS.forEach(w => t.includes(w) && s++); NEG.forEach(w => t.includes(w) && s--); return Math.sign(s); };
async function loadNews() {
  const sym = (cur || '').split('_')[0].toUpperCase(); const box = $('dnews');
  try {
    let it = await api('/api?r=news&q=' + encodeURIComponent(\`\${sym} crypto OR kripto coin\`)), g = false;
    if (it.length < 3) { it = await api('/api?r=news&q=' + encodeURIComponent('bitcoin crypto market kripto')); g = true; }
    const neg = it.filter(n => senti(n.title) < 0).length;
    box.innerHTML = (neg >= 2 ? '<div class="dn" style="margin-bottom:6px">⚠️ Banyak berita negatif. Tunda beli sampai jelas.</div>' : '') + (g ? '<div class="mut">Tidak ada berita khusus koin ini, menampilkan berita pasar kripto.</div>' : '') +
      '<ul>' + it.map(n => { const s = senti(n.title); return \`<li class="n"><span class="tag \${s > 0 ? 'pos' : s < 0 ? 'neg' : 'neu'}">\${s > 0 ? 'positif' : s < 0 ? 'negatif' : 'netral'}</span><a target="_blank" rel="noopener" href="\${n.link}">\${n.title}</a><br><small class="mut">\${n.source || ''} · \${n.date ? new Date(n.date).toLocaleDateString('id-ID') : ''}</small></li>\`; }).join('') + '</ul>';
  } catch (e) { box.innerHTML = \`<span class="mut">\${e.message}</span>\`; }
}

// ---------- Portofolio + alarm jual ----------
const pos = () => JSON.parse(localStorage.getItem('pos') || '[]'), savePos = a => localStorage.setItem('pos', JSON.stringify(a));
function addPos(sl, tp1) {
  const buy = parseFloat($('pb').value), r = parseFloat($('pr').value); if (!(buy > 0 && r > 0)) return alert('Isi harga beli dan jumlah uang.');
  const a = pos(); a.push({ id: Date.now(), pair: cur, sym: cur.split('_')[0].toUpperCase(), buy, rp: r, sl, tp1, sig: $('dbadge').textContent, t: Math.floor(Date.now() / 1000), peak: buy }); savePos(a); drawDpos(); liveHarga(); $('dpos').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
// ---------- Performa ----------
const hist = () => JSON.parse(localStorage.getItem('hist') || '[]'), saveHist = a => localStorage.setItem('hist', JSON.stringify(a));
let pchart, pline;
async function sellPos(id) {
  let p = pos().find(x => x.id === id); if (!p) return;
  let d; try { d = await api('/api?r=coin&pair=' + p.pair + '&tf=60'); } catch (e) { return alert('Harga belum bisa diambil, coba lagi.'); }
  const sell = d.buy > 0 ? d.buy : d.price;
  if (!confirm('Jual ' + p.sym + ' di harga ' + rp(sell) + '?')) return;
  p = pos().find(x => x.id === id); if (!p) return;
  const pnl = p.rp * (1 - FEE) / p.buy * sell * (1 - FEE) - p.rp;
  const why = sell <= p.sl ? 'Kena stop loss' : sell >= p.tp1 ? 'Kena target' : 'Jual manual';
  const h = hist(); h.push({ ...p, sell, pnl, why, out: Math.floor(Date.now() / 1000) }); saveHist(h);
  savePos(pos().filter(x => x.id !== id)); show('perf');
}
const delHist = id => { if (confirm('Hapus catatan ini?')) { saveHist(hist().filter(x => x.id !== id)); drawPerf(); } };
const uang = n => (n < 0 ? '−' : '+') + Rp(Math.abs(n));
const delPos = id => { if (confirm('Hapus posisi ini tanpa dicatat ke Performa?')) { savePos(pos().filter(x => x.id !== id)); drawPort(); drawDpos(); } };
const hari = x => new Date(x.out * 1000).toLocaleDateString('sv-SE');
const delDay = day => { if (confirm('Hapus semua catatan tanggal ' + day + '?')) { saveHist(hist().filter(x => hari(x) !== day)); drawPerf(); } };
const delAll = () => { if (confirm('Hapus SEMUA riwayat performa?')) { saveHist([]); drawPerf(); } };
function drawPerf() {
  const h = hist(), sum = a => a.reduce((s, x) => s + x.pnl, 0), days = {};
  h.forEach(x => (days[hari(x)] = days[hari(x)] || []).push(x));
  const today = days[new Date().toLocaleDateString('sv-SE')] || [];
  const win = a => a.filter(x => x.pnl > 0), n = (a, w) => a.filter(x => x.why === w).length + ' kali';
  const rate = a => a.length ? Math.round(win(a).length / a.length * 100) + '% dari ' + a.length : '–';
  const box = (judul, a) => \`<div style="margin-top:14px"><b>\${judul}</b><div class="grid">\${lv('Untung/rugi bersih', uang(sum(a)), cl(sum(a)))}\${lv('Menang', rate(a))}\${lv('Total untung', uang(sum(win(a))), 'up')}\${lv('Total rugi', uang(sum(a) - sum(win(a))), 'dn')}\${lv('Kena target', n(a, 'Kena target'), 'up')}\${lv('Kena stop loss', n(a, 'Kena stop loss'), 'dn')}</div></div>\`;
  $('pstat').innerHTML = box('Hari ini', today) + box('Semua waktu', h);
  const keys = Object.keys(days).sort();
  $('phist').innerHTML = keys.length ? [...keys].reverse().map(k => \`<div style="margin-top:14px"><div class="row sp"><b>\${new Date(k + 'T00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short' })}</b><b class="\${cl(sum(days[k]))}">\${uang(sum(days[k]))}</b><button onclick="delDay('\${k}')">Hapus hari</button></div>\` + [...days[k]].reverse().map(x => \`<div class="f"><div class="row sp"><span>\${x.sym} · \${x.why}</span><b class="\${cl(x.pnl)}">\${uang(x.pnl)} (\${pc(x.pnl / x.rp * 100)})</b></div><div class="row sp"><small class="mut">Beli \${rp(x.buy)} → jual \${rp(x.sell)} · modal \${Rp(x.rp)}</small><button onclick="delHist(\${x.id})">Hapus</button></div></div>\`).join('') + '</div>').join('') + '<button style="width:100%;margin-top:12px" onclick="delAll()">Hapus semua riwayat</button>' : '<div class="mut">Belum ada. Jual posisi dari tab Portofolio, hasilnya muncul di sini.</div>';
  if (!pchart) {
    pchart = LightweightCharts.createChart($('pchart'), { autoSize: true, layout: { background: { color: '#101824' }, textColor: '#8796aa' }, grid: { vertLines: { visible: false }, horzLines: { color: '#182333' } }, timeScale: { timeVisible: true } });
    pline = pchart.addHistogramSeries({ priceFormat: { type: 'price', precision: 0, minMove: 1 } });
  }
  const data = keys.map(k => ({ time: k, value: Math.round(sum(days[k])), color: sum(days[k]) < 0 ? '#fb7185' : '#34d399' }));
  pline.setData(data); pchart.timeScale().fitContent();
}
function exitStatus(p, d) {
  const a = d.a, price = d.buy > 0 ? d.buy : d.price; // harga jual realistis = bid
  const hi = Math.max(p.peak || p.buy, ...d.candles60.filter(x => x.t >= p.t).map(x => x.h)); p.peak = hi;
  const A = a.ok ? a.ind.atr : 0, trailOn = hi >= p.buy + (p.tp1 - p.buy) * .6, trail = hi - 1.5 * A;
  if (price <= Math.max(p.sl, p.buy * .8)) return ['JUAL', 'Stop loss kena. Jual sekarang di Indodax.'];
  if (trailOn && A && price <= trail) return ['JUAL', \`Trailing stop kena (\${rp(trail)}). Amankan profit, jual.\`];
  if (a.ok && a.exit.bear) return ['JUAL', 'Tren berbalik turun (EMA20<EMA50, MACD negatif). Jual.'];
  if (price >= p.tp1) return ['TP', \`Target 1 tercapai. Jual ±50%, geser stop ke harga beli (\${rp(p.buy)}).\`];
  if (a.ok && a.ind.rsi > 80) return ['WARN', 'RSI sangat panas. Siapkan jual / pasang trailing.'];
  return ['HOLD', trailOn ? \`Profit berjalan. Trailing stop \${rp(trail)}.\` : 'Tahan. Stop loss ' + rp(p.sl)];
}
async function pollPos() { const a = pos(); await Promise.all([...new Set(a.map(x => x.pair))].map(async pr => { try { P[pr] = await api(\`/api?r=coin&pair=\${pr}&tf=60\`); } catch (e) {} })); savePos(a); drawPort(); }
// hasil (Rp) bila posisi dijual di harga tertentu, sudah dipotong biaya beli & jual
const hasil = (p, h) => p.rp * (1 - FEE) / p.buy * h * (1 - FEE) - p.rp;
const duit = n => (n < 0 ? 'rugi ' : 'untung ') + Rp(Math.abs(n));
let jamHarga = '', liveBusy = false, T = {};
// untung/rugi langsung di halaman koin
function drawDpos() {
  const a = pos().filter(x => x.pair === cur);
  $('dpos').hidden = !a.length;
  $('dpos').innerHTML = a.map(p => {
    const now = T[p.pair] || (P[p.pair] && P[p.pair].buy);
    if (!now) return \`<div class="f"><b>Posisi \${p.sym}</b><div class="mut">Mengambil harga…</div></div>\`;
    const n = hasil(p, now);
    return \`<div class="f"><div class="mut">Anda beli \${Rp(p.rp)} di \${rp(p.buy)} · sekarang \${rp(now)}</div><div class="\${cl(n)}" style="font-size:28px;font-weight:800">\${duit(n)}</div><div class="\${cl(n)}">\${pc(n / p.rp * 100)} · uang kembali \${Rp(p.rp + n)}</div>\${now <= p.sl ? '<div class="dn"><b>Stop loss kena. Jual di Indodax.</b></div>' : now >= p.tp1 ? '<div class="up"><b>Target 1 tercapai.</b></div>' : ''}<small class="mut">\${jamHarga}</small><div class="row" style="margin-top:6px"><button onclick="sellPos(\${p.id})">Sudah saya jual</button><button onclick="delPos(\${p.id})">Hapus</button></div></div>\`;
  }).join('');
}
async function liveHarga() {
  if (liveBusy || !(view === 'port' ? pos().length : view === 'det' && pos().some(x => x.pair === cur))) return;
  liveBusy = true;
  try {
    const t = await api('/api?r=price');
    T = t; Object.keys(P).forEach(k => { if (t[k] > 0) P[k].buy = t[k]; });
    jamHarga = new Date().toLocaleTimeString('id-ID'); view === 'det' ? drawDpos() : drawPort();
  } catch (e) { jamHarga = 'gagal diperbarui, harga mungkin lama'; if (view === 'det') drawDpos(); } finally { liveBusy = false; }
}
function drawPort() {
  const a = pos(); if (!a.length) { $('plist').innerHTML = '<div class="card mut">Belum ada posisi. Buka koin lalu pilih "Saya sudah beli koin ini".</div>'; return; }
  $('plist').innerHTML = a.map(p => {
    const d = P[p.pair]; if (!d) return \`<div class="card">\${p.sym} memuat…</div>\`;
    const [st, msg] = exitStatus(p, d), bid = d.buy > 0 ? d.buy : d.price, qty = p.rp * (1 - FEE) / p.buy, val = qty * bid * (1 - FEE), pnl = val - p.rp;
    if (['JUAL', 'TP'].includes(st) && lastSt[p.id] !== st) { notify(\`\${p.sym}: \${st === 'JUAL' ? 'JUAL SEKARANG' : 'AMBIL PROFIT'}\`, msg); }
    lastSt[p.id] = st;
    return \`<div class="card"><div class="row sp"><div><b class="big">\${p.sym}</b><div class="mut">Beli \${rp(p.buy)} · modal \${Rp(p.rp)}</div></div><span class="badge \${st === 'HOLD' ? 'HOLD' : st}">\${st === 'JUAL' ? 'JUAL' : st === 'TP' ? 'AMBIL PROFIT' : st === 'WARN' ? 'WASPADA' : 'TAHAN'}</span></div>
      <div style="margin-top:12px" class="mut">Uang Anda sekarang</div><div class="big \${cl(pnl)}" style="font-size:28px">\${Rp(val)}</div>
      <div class="grid">\${lv('Untung', 'Rp ' + Math.round(Math.max(pnl, 0)).toLocaleString('id-ID'), pnl > 0 ? 'up' : '')}\${lv('Rugi', 'Rp ' + Math.round(Math.max(-pnl, 0)).toLocaleString('id-ID'), pnl < 0 ? 'dn' : '')}</div>
      <small class="mut">Harga \${rp(bid)} (\${pc(pnl / p.rp * 100)})\${jamHarga ? ' · ' + jamHarga : ''}</small>
      <div class="grid">\${lv('Stop loss', rp(p.sl), 'dn')}\${lv('Target 1', rp(p.tp1), 'up')}</div>
      <div class="grid">\${lv('Kalau kena stop ' + rp(p.sl), duit(hasil(p, p.sl)), cl(hasil(p, p.sl)))}\${lv('Kalau sampai target ' + rp(p.tp1), duit(hasil(p, p.tp1)), cl(hasil(p, p.tp1)))}\${lv('Balik modal di harga', rp(p.buy / (1 - FEE) ** 2))}</div>
      <div style="margin-top:8px">\${msg}</div><div class="row" style="margin-top:8px"><button onclick="openCoin('\${p.pair}')">Detail</button><button onclick="sellPos(\${p.id})">Sudah saya jual</button><button onclick="delPos(\${p.id})">Hapus</button></div></div>\`;
  }).join('');
}
function askNotif() { if ('Notification' in window) Notification.requestPermission().then(r => alert(r === 'granted' ? 'Alarm aktif. Biarkan tab ini terbuka.' : 'Notifikasi ditolak browser.')); }
function notify(t, b) {
  try { if (Notification.permission === 'granted') new Notification(t, { body: b }); } catch (e) {}
  try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(); o.connect(c.destination); o.frequency.value = 880; o.start(); setTimeout(() => o.stop(), 400); } catch (e) {}
}

document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button]')) { e.preventDefault(); e.target.click(); } });
runScan(); loadMarket();
setInterval(loadMarket, 15000); setInterval(() => view === 'det' && loadDet(false), 20000);
setInterval(() => pos().length && pollPos(), 30000); setInterval(() => runScan(), 180000); setInterval(quickScan, 15000); setInterval(liveHarga, 5000);
if (pos().length) pollPos();
</script>
</body>
</html>
`;

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#111c33"/><stop offset="1" stop-color="#050912"/></linearGradient>
    <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4ade80"/><stop offset="1" stop-color="#06b6d4"/></linearGradient>
    <linearGradient id="bar" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#16a34a"/><stop offset="1" stop-color="#bef264"/></linearGradient>
    <radialGradient id="gl" cx="30%" cy="25%" r="80%"><stop offset="0" stop-color="#22d3ee" stop-opacity=".22"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/></radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fef08a"/><stop offset="1" stop-color="#f59e0b"/></linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <rect width="512" height="512" rx="112" fill="url(#gl)"/>
  <path d="M370.9 159.6A150 150 0 1 0 370.9 352.4" fill="none" stroke="url(#ring)" stroke-width="58" stroke-linecap="round"/>
  <g stroke="#a3e635" stroke-width="7" stroke-linecap="round"><path d="M209 262V340"/><path d="M256 222V322"/><path d="M303 176V300"/></g>
  <g fill="url(#bar)"><rect x="194" y="280" width="30" height="46" rx="7"/><rect x="241" y="242" width="30" height="64" rx="7"/><rect x="288" y="198" width="30" height="86" rx="7"/></g>
  <circle cx="404" cy="256" r="30" fill="#f59e0b" opacity=".22"/>
  <circle cx="404" cy="256" r="19" fill="url(#gold)" stroke="#b45309" stroke-width="4"/>
</svg>`;

// ikon layar utama iPhone (PNG 180x180)
const ICON = Buffer.from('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', 'base64');

async function handler(req, res) {
  const u = new URL(req.url, 'http://x'), q = Object.fromEntries(u.searchParams), r = q.r;
  const send = (code, body, type = 'application/json', cache) => {
    const h = { 'Content-Type': type + '; charset=utf-8' }; if (cache) h['Cache-Control'] = cache;
    res.writeHead(code, h); res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  try {
    if (!r) return send(200, HTML, 'text/html');
    if (r === 'icon') { res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }); return res.end(ICON); }
    if (r === 'logo') return send(200, LOGO, 'image/svg+xml', 'public, max-age=86400');
    if (r === 'market') return send(200, { t: Date.now(), coins: await market() }, 'application/json', 's-maxage=10, stale-while-revalidate=20');
    if (r === 'price') { const t = (await jget('/api/ticker_all')).tickers || {}; return send(200, Object.fromEntries(Object.entries(t).map(([k, v]) => [k, +v.buy])), 'application/json', 'no-store'); }
    if (r === 'news') return send(200, await news(String(q.q || 'crypto').slice(0, 100)), 'application/json', 's-maxage=300, stale-while-revalidate=600');
    if (r === 'scan') {
      const limit = Math.min(+q.limit || 70, 120), coins = (await market()).filter(c => !c.maint && c.price > 0), liq = coins.filter(c => c.vol >= MINVOL);
      const pick = new Map(), add = a => a.forEach(c => pick.set(c.pair, c));
      add([...liq].sort((a, b) => b.vol - a.vol).slice(0, Math.ceil(limit * .45)));
      add([...liq].filter(c => c.ch24 != null).sort((a, b) => b.ch24 - a.ch24).slice(0, Math.ceil(limit * .4)));
      add([...liq].filter(c => c.ch7 != null).sort((a, b) => b.ch7 - a.ch7).slice(0, Math.ceil(limit * .2)));
      const want = q.pairs ? String(q.pairs).split(',').slice(0, 10) : null;
      const list = want ? coins.filter(c => want.includes(c.pair)) : [...pick.values()].slice(0, limit), out = []; let i = 0;
      await Promise.all(Array.from({ length: 10 }, async () => {
        while (i < list.length) {
          const c = list[i++];
          try { out.push({ pair: c.pair, sym: c.sym, name: c.name, price: c.price, ch24: c.ch24, vol: c.vol, a: analyze(await candles(c.pair, '60', 240), c) }); } catch (e) {}
        }
      }));
      out.sort((x, y) => y.a.score - x.a.score);
      return send(200, { t: Date.now(), total: coins.length, scanned: list.length, results: out }, 'application/json', q.pairs ? 's-maxage=10' : 's-maxage=60, stale-while-revalidate=120');
    }
    if (r === 'coin') {
      const pair = String(q.pair || '').toLowerCase();
      if (!/^[a-z0-9]{2,15}_idr$/.test(pair)) throw new Error('Pair tidak valid');
      const tf = ['15', '60', '240', '1D'].includes(q.tf) ? q.tf : '60';
      const [tkr, cs60, csTf, all] = await Promise.all([jget('/api/ticker/' + pair), candles(pair, '60', 240), tf === '60' ? null : candles(pair, tf, 240), market().catch(() => [])]);
      const k = tkr.ticker || {}, m = all.find(x => x.pair === pair) || {};
      const tk = { price: +k.last, buy: +k.buy, sell: +k.sell, vol: +k.vol_idr || 0, ch24: m.ch24 != null ? m.ch24 : null, spread: +k.buy > 0 && +k.sell > 0 ? (k.sell - k.buy) / k.sell * 100 : null };
      return send(200, { pair, sym: m.sym || pair.split('_')[0].toUpperCase(), name: m.name || '', price: tk.price, buy: tk.buy, sell: tk.sell, vol: tk.vol, ch24: tk.ch24, ch7: m.ch7 != null ? m.ch7 : null, spread: tk.spread, candles: csTf || cs60, candles60: cs60, a: analyze(cs60, tk) }, 'application/json', 's-maxage=5, stale-while-revalidate=10');
    }
    send(404, { error: 'rute tidak dikenal' });
  } catch (e) { send(500, { error: e.message }); }
}

module.exports = handler;
module.exports.config = { maxDuration: 30 };
if (require.main === module) {
  const port = process.env.PORT || 3000;
  require('http').createServer(handler).listen(port, () => console.log('Buka http://localhost:' + port));
}

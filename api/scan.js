// Pindai kandidat terbaik dari semua koin Indodax, analisis mendalam lalu urutkan berdasarkan skor.
const L = require('./_lib');
module.exports = async (req, res) => {
  try {
    const limit = Math.min(+req.query.limit || 70, 120);
    const coins = (await L.market()).filter(c => !c.maint && c.price > 0);
    const liq = coins.filter(c => c.vol >= L.MINVOL);
    const pick = new Map(), add = a => a.forEach(c => pick.set(c.pair, c));
    add([...liq].sort((a, b) => b.vol - a.vol).slice(0, Math.ceil(limit * .45)));
    add([...liq].filter(c => c.ch24 != null).sort((a, b) => b.ch24 - a.ch24).slice(0, Math.ceil(limit * .4)));
    add([...liq].filter(c => c.ch7 != null).sort((a, b) => b.ch7 - a.ch7).slice(0, Math.ceil(limit * .2)));
    const list = [...pick.values()].slice(0, limit), out = []; let i = 0;
    await Promise.all(Array.from({ length: 10 }, async () => {
      while (i < list.length) {
        const c = list[i++];
        try { out.push({ pair: c.pair, sym: c.sym, name: c.name, price: c.price, ch24: c.ch24, vol: c.vol, a: L.analyze(await L.candles(c.pair, '60', 240), c) }); } catch (e) {}
      }
    }));
    out.sort((x, y) => y.a.score - x.a.score);
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    res.status(200).json({ t: Date.now(), total: coins.length, scanned: list.length, results: out });
  } catch (e) { res.status(500).json({ error: e.message }); }
};

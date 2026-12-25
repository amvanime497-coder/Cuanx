const L = require('./_lib');
module.exports = async (req, res) => {
  try {
    const pair = String(req.query.pair || '').toLowerCase();
    if (!/^[a-z0-9]{2,15}_idr$/.test(pair)) throw new Error('Pair tidak valid');
    const tf = ['15', '60', '240', '1D'].includes(req.query.tf) ? req.query.tf : '60';
    const [tkr, cs60, csTf, all] = await Promise.all([
      L.jget('/api/ticker/' + pair), L.candles(pair, '60', 240),
      tf === '60' ? null : L.candles(pair, tf, 240), L.market().catch(() => [])
    ]);
    const k = tkr.ticker || {}, m = all.find(x => x.pair === pair) || {};
    const tk = { price: +k.last, buy: +k.buy, sell: +k.sell, vol: +k.vol_idr || 0, ch24: m.ch24 != null ? m.ch24 : null, spread: +k.buy > 0 && +k.sell > 0 ? (k.sell - k.buy) / k.sell * 100 : null };
    res.setHeader('Cache-Control', 's-maxage=5, stale-while-revalidate=10');
    res.status(200).json({ pair, sym: m.sym || pair.split('_')[0].toUpperCase(), name: m.name || '', price: tk.price, buy: tk.buy, sell: tk.sell, vol: tk.vol, ch24: tk.ch24, ch7: m.ch7 != null ? m.ch7 : null, spread: tk.spread, candles: csTf || cs60, candles60: cs60, a: L.analyze(cs60, tk) });
  } catch (e) { res.status(500).json({ error: e.message }); }
};

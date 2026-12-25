const L = require('./_lib');
module.exports = async (req, res) => {
  try {
    const q = String(req.query.q || 'crypto').slice(0, 100);
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.status(200).json(await L.news(q));
  } catch (e) { res.status(500).json({ error: e.message }); }
};

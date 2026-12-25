const L = require('./_lib');
module.exports = async (req, res) => {
  try {
    const coins = await L.market();
    res.setHeader('Cache-Control', 's-maxage=10, stale-while-revalidate=20');
    res.status(200).json({ t: Date.now(), coins });
  } catch (e) { res.status(500).json({ error: e.message }); }
};

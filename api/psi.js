// Google PageSpeed Insights proxy. Uses PSI_API_KEY (free Google Cloud key) when set,
// so the widget is not limited by Google's shared keyless quota. Results cached 6 h.
const CATS = ['performance', 'seo', 'accessibility', 'best-practices'];

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();

  let url = String((req.query && req.query.url) || '').trim();
  const strategy = (req.query && req.query.strategy) === 'desktop' ? 'desktop' : 'mobile';
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try {
    const u = new URL(url);
    if (!/\./.test(u.hostname) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname)) throw new Error('bad host');
  } catch (e) {
    return res.status(400).json({ error: { message: 'Invalid URL' } });
  }

  let q = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=' + encodeURIComponent(url) + '&strategy=' + strategy;
  CATS.forEach(c => { q += '&category=' + c; });
  if (process.env.PSI_API_KEY) q += '&key=' + encodeURIComponent(process.env.PSI_API_KEY);

  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 55000);
    const r = await fetch(q, { signal: ctl.signal });
    clearTimeout(t);
    const j = await r.json();
    if (!r.ok) {
      const msg = (j.error && j.error.message) || ('PageSpeed request failed (' + r.status + ')');
      return res.status(r.status).json({ error: { message: msg, keyed: !!process.env.PSI_API_KEY } });
    }
    // Drop the heavy bits the widget never reads (screenshots, full-page traces).
    const lr = j.lighthouseResult || {};
    if (lr.audits) {
      delete lr.audits['final-screenshot'];
      delete lr.audits['screenshot-thumbnails'];
      delete lr.audits['full-page-screenshot'];
    }
    delete lr.fullPageScreenshot;
    delete lr.i18n;
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=86400');
    return res.status(200).json(j);
  } catch (e) {
    return res.status(504).json({ error: { message: e.name === 'AbortError' ? 'PageSpeed timed out' : String(e.message || e) } });
  }
};

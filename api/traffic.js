// SXA SEO Analyzer — traffic & popularity: /api/traffic?domain=example.com
// Free sources: Tranco rank, RDAP registration, Wayback Machine history.
// Optional: set SEMRUSH_API_KEY in Vercel env vars for visit estimates, countries, trend and top keywords.
'use strict';

const UA = 'Mozilla/5.0 (compatible; SXA-SEO-Analyzer/1.0; +https://zaheerabas.github.io/seo-analyzer/)';
const SLD = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.pk', 'net.pk', 'org.pk', 'edu.pk', 'gov.pk', 'com.au', 'net.au', 'org.au', 'co.in', 'net.in', 'org.in', 'com.br', 'co.za', 'com.cn', 'co.nz', 'com.sg', 'com.my', 'com.tr', 'com.mx', 'co.jp', 'com.sa', 'com.eg', 'com.bd', 'co.id', 'com.ph', 'com.vn', 'com.ar', 'com.co', 'co.kr', 'com.hk', 'com.tw', 'co.il', 'com.ng', 'co.ke']);

function rootDomain(input) {
  let h = String(input || '').trim().toLowerCase();
  h = h.replace(/^https?:\/\//, '').split(/[/?#]/)[0].split(':')[0].replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) return null;
  const p = h.split('.');
  return SLD.has(p.slice(-2).join('.')) && p.length >= 3 ? p.slice(-3).join('.') : p.slice(-2).join('.');
}

async function request(url, timeout) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeout || 8000);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': UA, 'Accept': 'application/json, application/rdap+json, text/plain, */*' } });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) {}
    return { ok: r.ok, status: r.status, text, data };
  } finally { clearTimeout(t); }
}

async function tranco(d) {
  const r = await request('https://tranco-list.eu/api/ranks/domain/' + encodeURIComponent(d));
  if (!r.ok || !r.data) return { available: false };
  const history = (r.data.ranks || []).map((x) => ({ date: x.date, rank: x.rank })).sort((a, b) => (a.date < b.date ? -1 : 1));
  const last = history[history.length - 1];
  return { available: true, rank: last ? last.rank : null, date: last ? last.date : null, history };
}

async function wayback(d) {
  const r = await request('https://web.archive.org/cdx/search/cdx?url=' + encodeURIComponent(d) + '&output=json&fl=timestamp&collapse=timestamp:4&limit=60', 12000);
  if (!r.ok || !Array.isArray(r.data)) return { available: false, years: [] };
  const ts = r.data.slice(1).map((x) => x[0]).filter(Boolean);
  if (!ts.length) return { available: true, first: null, years: [] };
  const f = ts[0];
  return { available: true, first: f.slice(0, 4) + '-' + f.slice(4, 6) + '-' + f.slice(6, 8), years: Array.from(new Set(ts.map((t) => t.slice(0, 4)))) };
}

async function waybackLatest(d) {
  const r = await request('https://archive.org/wayback/available?url=' + encodeURIComponent(d));
  const s = r.data && r.data.archived_snapshots && r.data.archived_snapshots.closest;
  if (!s || !s.timestamp) return null;
  return s.timestamp.slice(0, 4) + '-' + s.timestamp.slice(4, 6) + '-' + s.timestamp.slice(6, 8);
}

async function rdap(d) {
  const r = await request('https://rdap.org/domain/' + encodeURIComponent(d));
  const j = r.data;
  if (!r.ok || !j) return { available: false };
  const ev = {};
  (j.events || []).forEach((e) => { ev[e.eventAction] = e.eventDate; });
  let registrar = null;
  (j.entities || []).forEach((en) => {
    if ((en.roles || []).indexOf('registrar') > -1) {
      const v = en.vcardArray && en.vcardArray[1];
      const fn = v && v.find((x) => x[0] === 'fn');
      registrar = fn ? fn[3] : (en.handle || null);
    }
  });
  return {
    available: true,
    created: ev.registration || null,
    expires: ev.expiration || null,
    updated: ev['last changed'] || null,
    registrar,
    nameservers: (j.nameservers || []).map((n) => String(n.ldhName || '').toLowerCase()).filter(Boolean),
    status: j.status || []
  };
}

function csv(text) {
  const t = String(text || '').trim();
  if (!t) return { error: 'Empty response' };
  if (/^ERROR/i.test(t)) return { error: t.slice(0, 160), none: /NOTHING FOUND/i.test(t) };
  return { rows: t.split(/\r?\n/).slice(1).map((l) => l.split(';')) };
}

async function semrush(d, key) {
  const base = 'https://api.semrush.com/?key=' + encodeURIComponent(key) + '&domain=' + encodeURIComponent(d);
  const ranks = csv((await request(base + '&type=domain_ranks&export_columns=Db,Rk,Or,Ot,Oc,Ad,At,Ac', 12000)).text);
  if (ranks.error) return ranks.none ? { countries: [], total: null } : { error: ranks.error };
  const countries = ranks.rows.map((v) => ({ db: v[0], rank: +v[1] || null, keywords: +v[2] || 0, traffic: +v[3] || 0, cost: +v[4] || 0, paidKeywords: +v[5] || 0, paidTraffic: +v[6] || 0, paidCost: +v[7] || 0 }))
    .filter((c) => c.db && (c.traffic || c.keywords || c.paidTraffic)).sort((a, b) => b.traffic - a.traffic);
  if (!countries.length) return { countries: [], total: null };
  const total = countries.reduce((a, c) => ({ traffic: a.traffic + c.traffic, keywords: a.keywords + c.keywords, cost: a.cost + c.cost, paidTraffic: a.paidTraffic + c.paidTraffic }), { traffic: 0, keywords: 0, cost: 0, paidTraffic: 0 });
  const db = countries[0].db;
  const [kw, hist] = await Promise.allSettled([
    request(base + '&type=domain_organic&database=' + db + '&display_limit=10&display_sort=tr_desc&export_columns=Ph,Po,Nq,Tr,Ur', 12000),
    request(base + '&type=domain_rank_history&database=' + db + '&display_limit=13&export_columns=Dt,Ot,Or,At', 12000)
  ]);
  const kwc = kw.status === 'fulfilled' ? csv(kw.value.text) : { error: 'failed' };
  const hc = hist.status === 'fulfilled' ? csv(hist.value.text) : { error: 'failed' };
  const keywords = kwc.rows ? kwc.rows.map((v) => ({ keyword: v[0], position: v[1], volume: +v[2] || 0, trafficPct: v[3], url: v[4] })) : [];
  const history = hc.rows ? hc.rows.map((v) => ({ date: String(v[0]).slice(0, 4) + '-' + String(v[0]).slice(4, 6), traffic: +v[1] || 0, keywords: +v[2] || 0, paid: +v[3] || 0 })).reverse() : [];
  return { db, total, countries, keywords, history };
}

function settled(p) { return p.status === 'fulfilled' ? p.value : null; }

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const d = rootDomain(req.query.domain || req.query.url);
  if (!d) { res.status(400).json({ code: 'sxa_error', message: 'Invalid domain.' }); return; }
  const key = process.env.SEMRUSH_API_KEY || '';
  const out = await Promise.allSettled([tranco(d), wayback(d), waybackLatest(d), rdap(d), key ? semrush(d, key) : Promise.resolve(null)]);
  const wb = settled(out[1]) || { available: false, years: [] };
  wb.last = settled(out[2]);
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
  res.status(200).json({ domain: d, tranco: settled(out[0]) || { available: false }, wayback: wb, rdap: settled(out[3]) || { available: false }, semrush: settled(out[4]), semrush_enabled: !!key });
};

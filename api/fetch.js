// SXA SEO Analyzer — Vercel serverless function: /api/fetch?url=example.com
'use strict';
const UA = 'Mozilla/5.0 (compatible; SXA-SEO-Analyzer/1.0; +https://zaheerabas.github.io/seo-analyzer/)';
const KEEP = ['content-type', 'content-encoding', 'cache-control', 'x-robots-tag', 'server', 'strict-transport-security', 'x-frame-options', 'x-content-type-options', 'content-security-policy', 'last-modified', 'etag', 'vary', 'x-powered-by', 'x-cache', 'cf-cache-status', 'x-litespeed-cache', 'age', 'referrer-policy', 'permissions-policy', 'x-xss-protection', 'link', 'content-language', 'x-generator'];

function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || /\.(localhost|local|internal|lan|home)$/.test(h)) return true;
  if (h.includes(':')) return true; // raw IPv6 literals
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const p = h.split('.').map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
  }
  return false;
}

async function readLimited(res, max) {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length;
    if (n >= max) { try { await reader.cancel(); } catch (e) {} break; }
  }
  const out = new Uint8Array(Math.min(n, max)); let o = 0;
  for (const c of chunks) { const take = Math.min(c.length, out.length - o); out.set(c.subarray(0, take), o); o += take; if (o >= out.length) break; }
  return out;
}

function decode(buf, contentType) {
  let cs = ((contentType || '').match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs) {
    const head = new TextDecoder('utf-8').decode(buf.subarray(0, 4096));
    cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  }
  try { return new TextDecoder(cs || 'utf-8').decode(buf); } catch (e) { return new TextDecoder('utf-8').decode(buf); }
}

async function get(url, opts) {
  const o = Object.assign({ max: 3 * 1024 * 1024, timeout: 15000, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' }, opts || {});
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeout);
  let cur = url, hops = 0, ttfb = null;
  const chain = [];
  const t0 = Date.now();
  try {
    for (;;) {
      const u = new URL(cur);
      if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) throw new Error('redirected to a disallowed URL');
      const res = await fetch(cur, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, 'Accept': o.accept, 'Accept-Language': 'en-US,en;q=0.9' } });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc && hops < 5) {
        chain.push({ url: cur, status: res.status });
        cur = new URL(loc, cur).href; hops++;
        try { if (res.body) await res.body.cancel(); } catch (e) {}
        continue;
      }
      ttfb = Date.now() - t0;
      const buf = await readLimited(res, o.max);
      return { res, url: cur, hops, buf, chain, ttfb };
    }
  } finally { clearTimeout(timer); }
}

async function sxaFetch(input) {
  let url = String(input || '').trim();
  if (!url) throw httpErr(400, 'Missing url parameter.');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  let u;
  try { u = new URL(url); } catch (e) { throw httpErr(400, 'Invalid URL.'); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || isPrivateHost(u.hostname)) throw httpErr(400, 'Invalid or disallowed URL.');

  const t0 = Date.now();
  let main;
  try { main = await get(u.href); }
  catch (e) { throw httpErr(502, 'Could not reach the site: ' + (e.name === 'AbortError' ? 'timed out after 15s' : e.message)); }
  const ms = Date.now() - t0;

  const headers = {};
  KEEP.forEach((k) => { const v = main.res.headers.get(k); if (v) headers[k] = v; });
  const html = decode(main.buf, headers['content-type']);
  const origin = new URL(main.url).origin;

  const robots = { found: false, content: '' };
  let ads_txt = { found: false };
  let llms_txt = { found: false };
  await Promise.all([
    (async () => {
      try {
        const r = await get(origin + '/robots.txt', { max: 512 * 1024, timeout: 8000, accept: 'text/plain,*/*' });
        if (r.res.status === 200) {
          const t = decode(r.buf, r.res.headers.get('content-type'));
          if (t.trim() && !/<html/i.test(t)) { robots.found = true; robots.content = t.slice(0, 20000); }
        }
      } catch (e) {}
    })(),
    (async () => {
      try {
        const r = await get(origin + '/ads.txt', { max: 256 * 1024, timeout: 8000, accept: 'text/plain,*/*' });
        if (r.res.status === 200) {
          const t = decode(r.buf, r.res.headers.get('content-type'));
          if (t.trim() && !/<html/i.test(t)) {
            const lines = t.split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
            const g = lines.filter((l) => /^google\.com\s*,/i.test(l));
            ads_txt = { found: true, lines: lines.length, google: g.length > 0, pubs: Array.from(new Set(g.map((l) => (l.split(',')[1] || '').trim()))).slice(0, 5), content: t.slice(0, 5000) };
          }
        }
      } catch (e) {}
    })(),
    (async () => {
      try {
        const r = await get(origin + '/llms.txt', { max: 256 * 1024, timeout: 8000, accept: 'text/plain,text/markdown,*/*' });
        if (r.res.status === 200) {
          const t = decode(r.buf, r.res.headers.get('content-type'));
          if (t.trim() && !/<html/i.test(t)) llms_txt = { found: true, size: r.buf.length, title: ((t.match(/^#\s+(.+)$/m) || [])[1] || '').trim(), links: (t.match(/\]\(https?:[^)]+\)/g) || []).length, content: t.slice(0, 3000) };
        }
      } catch (e) {}
    })()
  ]);

  let sitemaps = Array.from(new Set(Array.from(robots.content.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim), (m) => m[1])));
  if (!sitemaps.length) {
    for (const p of ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml']) {
      try {
        const r = await get(origin + p, { max: 4096, timeout: 8000, accept: 'application/xml,text/xml,*/*' });
        if (r.res.status === 200 && /<(urlset|sitemapindex)/i.test(decode(r.buf, ''))) { sitemaps.push(origin + p); break; }
      } catch (e) {}
    }
  }

  let sitemap_info = null;
  async function readSitemap(su, max, timeout) {
    const r = await get(su, { max: max, timeout: timeout, accept: 'application/xml,text/xml,*/*' });
    if (r.res.status !== 200) return null;
    const x = decode(r.buf, r.res.headers.get('content-type'));
    return { isIndex: /<sitemapindex/i.test(x), locs: Array.from(x.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/gi), (m) => m[1]), lastmods: Array.from(x.matchAll(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/gi), (m) => m[1]) };
  }
  if (sitemaps.length) {
    try {
      const first = await readSitemap(sitemaps[0], 5 * 1024 * 1024, 8000);
      if (first) {
        let urlCount = first.isIndex ? 0 : first.locs.length, mods = first.isIndex ? [] : first.lastmods.slice(), sampled = 0;
        if (first.isIndex) {
          const kids = first.locs.slice(0, 10);
          const res = await Promise.allSettled(kids.map((k) => readSitemap(k, 3 * 1024 * 1024, 6000)));
          res.forEach((x) => { if (x.status === 'fulfilled' && x.value) { sampled++; urlCount += x.value.locs.length; mods = mods.concat(x.value.lastmods); } });
          if (!mods.length) mods = first.lastmods.slice();
        }
        const now = Date.now(), times = mods.map((m) => Date.parse(m)).filter((t) => !isNaN(t) && t <= now + 864e5);
        sitemap_info = {
          url: sitemaps[0], type: first.isIndex ? 'index' : 'urlset', count: first.locs.length,
          url_count: urlCount, children_total: first.isIndex ? first.locs.length : 0, children_read: sampled,
          newest: times.length ? new Date(Math.max.apply(null, times)).toISOString() : null,
          oldest: times.length ? new Date(Math.min.apply(null, times)).toISOString() : null,
          recent30: times.filter((t) => now - t < 30 * 864e5).length,
          recent90: times.filter((t) => now - t < 90 * 864e5).length
        };
      }
    } catch (e) {}
  }

  return { url: u.href, final_url: main.url, status: main.res.status, time_ms: ms, ttfb_ms: main.ttfb, size: main.buf.length, redirects: main.hops, redirect_chain: main.chain, headers, html, robots, ads_txt, llms_txt, sitemaps, sitemap_info };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  try {
    res.status(200).json(await sxaFetch(req.query.url));
  } catch (e) {
    res.status(e.status || 500).json({ code: 'sxa_error', message: e.message || 'Unexpected error.' });
  }
};

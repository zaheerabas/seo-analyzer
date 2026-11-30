// SXA SEO Analyzer — site crawler: /api/crawl?url=example.com&limit=30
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

/* ---------- crawler ---------- */
const SKIP_EXT = /\.(jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|pdf|zip|rar|7z|gz|tar|mp4|mp3|wav|avi|mov|webm|ogg|css|js|json|xml|txt|csv|xlsx?|docx?|pptx?|woff2?|ttf|eot|exe|dmg|apk)(\?|$)/i;
const SKIP_PATH = /\/(wp-admin|wp-login|wp-json|cart|checkout|my-account|feed|xmlrpc)(\/|\.|$)|[?&](add-to-cart|replytocom|share|orderby|filter_|min_price|max_price)=/i;

function ent(s) {
  return String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/\s+/g, ' ').trim();
}
function attrs(tag) {
  const o = {}; let m; const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  while ((m = re.exec(tag))) o[m[1].toLowerCase()] = m[3] != null ? m[3] : (m[4] != null ? m[4] : m[5]);
  return o;
}
function hostKey(h) { return String(h || '').toLowerCase().replace(/^www\./, ''); }
function normLink(href, base) {
  try {
    const u = new URL(href, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'].forEach((k) => u.searchParams.delete(k));
    return u.href;
  } catch (e) { return null; }
}
function parsePage(html, base) {
  const out = { title: '', desc: '', robots: '', canonical: '', h1: [], words: 0, links: [], imgs: 0, imgsNoAlt: 0, schema: [], lang: '' };
  const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i); out.title = tm ? ent(tm[1].replace(/<[^>]+>/g, '')) : '';
  (html.match(/<meta\b[^>]*>/gi) || []).forEach((t) => { const a = attrs(t); const n = (a.name || a.property || '').toLowerCase(); if (n === 'description' && !out.desc) out.desc = ent(a.content); if (n === 'robots') out.robots = (a.content || '').toLowerCase(); });
  (html.match(/<link\b[^>]*>/gi) || []).forEach((t) => { const a = attrs(t); if (/\bcanonical\b/i.test(a.rel || '') && !out.canonical) out.canonical = normLink(ent(a.href), base) || ''; });
  const lm = html.match(/<html\b[^>]*\blang\s*=\s*["']?([a-zA-Z-]+)/i); out.lang = lm ? lm[1] : '';
  let m; const h1re = /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi; while ((m = h1re.exec(html))) out.h1.push(ent(m[1].replace(/<[^>]+>/g, ' ')));
  const body = html.replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const bm = body.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
  const txt = ent((bm ? bm[1] : body).replace(/<[^>]+>/g, ' '));
  out.words = (txt.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
  (html.match(/<a\b[^>]*>/gi) || []).forEach((t) => { const a = attrs(t); if (a.href) { const l = normLink(ent(a.href), base); if (l) out.links.push({ url: l, nofollow: /nofollow/i.test(a.rel || '') }); } });
  (html.match(/<img\b[^>]*>/gi) || []).forEach((t) => { out.imgs++; if (!/\balt\s*=/i.test(t)) out.imgsNoAlt++; });
  const ldre = /<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  const types = new Set();
  const walk = (o) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(walk); if (o['@type']) [].concat(o['@type']).forEach((x) => types.add(String(x))); Object.keys(o).forEach((k) => { if (k !== '@context' && typeof o[k] === 'object') walk(o[k]); }); };
  while ((m = ldre.exec(html))) { try { walk(JSON.parse(m[1].trim())); } catch (e) {} }
  out.schema = Array.from(types).slice(0, 8);
  return out;
}

async function crawlSite(input, limit) {
  let start = String(input || '').trim();
  if (!start) throw httpErr(400, 'Missing url parameter.');
  if (!/^https?:\/\//i.test(start)) start = 'https://' + start;
  let u0; try { u0 = new URL(start); } catch (e) { throw httpErr(400, 'Invalid URL.'); }
  if (isPrivateHost(u0.hostname) || !u0.hostname.includes('.')) throw httpErr(400, 'Invalid or disallowed URL.');
  const site = hostKey(u0.hostname);
  const T0 = Date.now(), BUDGET = 42000;
  const queue = [{ url: normLink(start, start), depth: 0 }], seen = new Set([queue[0].url]), pages = [], inlinks = new Map(), external = new Map();
  const addSrc = (map, target, src) => { if (!map.has(target)) map.set(target, []); const a = map.get(target); if (a.length < 5 && a.indexOf(src) < 0) a.push(src); };

  async function visit(item) {
    const t = Date.now();
    try {
      const r = await get(item.url, { max: 2 * 1024 * 1024, timeout: 10000 });
      const ms = Date.now() - t, ct = r.res.headers.get('content-type') || '';
      const p = { url: item.url, final: r.url, status: r.res.status, redirects: r.hops, ms, ttfb: r.ttfb, size: r.buf.length, depth: item.depth, html: /html/i.test(ct) };
      if (p.html && r.res.status < 400) {
        const d = parsePage(decode(r.buf, ct), r.url);
        Object.assign(p, { title: d.title, desc: d.desc, robots: d.robots, canonical: d.canonical, h1: d.h1.slice(0, 3), h1Count: d.h1.length, words: d.words, imgs: d.imgs, imgsNoAlt: d.imgsNoAlt, schema: d.schema, lang: d.lang });
        let intl = 0, ext = 0;
        d.links.forEach((l) => {
          let h; try { h = hostKey(new URL(l.url).hostname); } catch (e) { return; }
          if (h === site) {
            intl++;
            addSrc(inlinks, l.url, item.url);
            if (!seen.has(l.url) && !SKIP_EXT.test(l.url) && !SKIP_PATH.test(l.url) && seen.size < limit * 6) { seen.add(l.url); queue.push({ url: l.url, depth: item.depth + 1 }); }
          } else { ext++; if (item.depth <= 1) addSrc(external, l.url, item.url); }
        });
        p.internalLinks = intl; p.externalLinks = ext;
      }
      return p;
    } catch (e) {
      return { url: item.url, status: 0, error: e.name === 'AbortError' ? 'Timed out' : String(e.message || e), ms: Date.now() - t, depth: item.depth };
    }
  }

  while (queue.length && pages.length < limit && Date.now() - T0 < BUDGET) {
    const batch = queue.splice(0, Math.min(6, limit - pages.length));
    const res = await Promise.all(batch.map(visit));
    res.forEach((p) => pages.push(p));
  }

  // status of internal links that were discovered but not crawled (sample)
  const crawled = new Set(pages.map((p) => p.url));
  const unchecked = Array.from(inlinks.keys()).filter((u) => !crawled.has(u) && !SKIP_PATH.test(u)).slice(0, 40);
  const extList = Array.from(external.keys()).filter((u) => !/^https?:\/\/(www\.)?(facebook|instagram|linkedin|twitter|x|youtube|tiktok|pinterest|wa\.me|api\.whatsapp)\./i.test(u)).slice(0, 40);
  async function probe(u) {
    try { const r = await get(u, { max: 4096, timeout: 7000, accept: '*/*' }); return { url: u, status: r.res.status }; }
    catch (e) { return { url: u, status: 0, error: e.name === 'AbortError' ? 'Timed out' : 'Unreachable' }; }
  }
  const linkChecks = [];
  const toProbe = unchecked.map((u) => ['internal', u]).concat(extList.map((u) => ['external', u]));
  for (let i = 0; i < toProbe.length && Date.now() - T0 < BUDGET + 12000; i += 10) {
    const part = toProbe.slice(i, i + 10);
    const res = await Promise.all(part.map((x) => probe(x[1])));
    res.forEach((r, j) => linkChecks.push(Object.assign(r, { type: part[j][0] })));
  }
  const broken = [];
  pages.forEach((p) => { if (p.status >= 400 || p.status === 0) broken.push({ url: p.url, status: p.status, error: p.error || null, type: 'internal', sources: inlinks.get(p.url) || [] }); });
  linkChecks.forEach((c) => { if (c.status >= 400 || c.status === 0) broken.push({ url: c.url, status: c.status, error: c.error || null, type: c.type, sources: (c.type === 'internal' ? inlinks : external).get(c.url) || [] }); });

  return { start: queue.length || pages.length ? pages[0] && pages[0].url : start, site, limit, crawled: pages.length, discovered: seen.size, ms: Date.now() - T0, pages, broken, linksChecked: linkChecks.length + pages.length };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const limit = Math.max(5, Math.min(50, parseInt(req.query.limit, 10) || 30));
  try {
    const data = await crawlSite(req.query.url, limit);
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json(data);
  } catch (e) {
    res.status(e.status || 500).json({ code: 'sxa_error', message: e.message || 'Unexpected error.' });
  }
};

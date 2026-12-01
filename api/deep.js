// SXA SEO Analyzer — hosting, DNS, SSL, redirects and page-weight data: /api/deep?url=example.com
'use strict';
const dns = require('dns').promises;
const tls = require('tls');

const UA = 'Mozilla/5.0 (compatible; SXA-SEO-Analyzer/1.0; +https://zaheerabas.github.io/seo-analyzer/)';

function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

function isPrivateIP(ip) {
  if (!ip) return true;
  if (ip.includes(':')) {
    const v = ip.toLowerCase();
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') || v.startsWith('::ffff:192.168.');
  }
  const p = ip.split('.').map(Number);
  return p[0] === 10 || p[0] === 127 || p[0] === 0 || p[0] >= 224 ||
    (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}
function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || /\.(localhost|local|internal|lan|home)$/.test(h)) return true;
  if (h.includes(':')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return isPrivateIP(h);
  return false;
}

function within(p, ms, fallback) {
  let t;
  return Promise.race([p, new Promise(r => { t = setTimeout(() => r(fallback), ms); })]).finally(() => clearTimeout(t));
}

async function readCount(res, max) {
  if (!res.body) return 0;
  const reader = res.body.getReader(); let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n >= max) { try { await reader.cancel(); } catch (e) {} break; }
  }
  return n;
}
async function readText(res, max) {
  if (!res.body) return '';
  const reader = res.body.getReader(); const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length;
    if (n >= max) { try { await reader.cancel(); } catch (e) {} break; }
  }
  const buf = new Uint8Array(Math.min(n, max)); let o = 0;
  for (const c of chunks) { const k = Math.min(c.length, buf.length - o); buf.set(c.subarray(0, k), o); o += k; if (o >= buf.length) break; }
  return new TextDecoder('utf-8').decode(buf);
}

// Follow redirects by hand so every hop is recorded and checked.
async function follow(url, opts) {
  const o = Object.assign({ timeout: 9000, method: 'GET', body: false, max: 3 * 1024 * 1024 }, opts || {});
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeout);
  const chain = []; let cur = url; const t0 = Date.now();
  try {
    for (let hop = 0; ; hop++) {
      const u = new URL(cur);
      if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) throw new Error('redirected to a disallowed address');
      const res = await fetch(cur, { method: o.method, redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, 'Accept': '*/*', 'Accept-Encoding': 'gzip, deflate, br' } });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc && hop < 6) {
        chain.push({ url: cur, status: res.status });
        try { await res.body?.cancel(); } catch (e) {}
        cur = new URL(loc, cur).href; continue;
      }
      chain.push({ url: cur, status: res.status });
      let text = null, size = null;
      if (o.body === 'text') text = await readText(res, o.max);
      else if (o.body === 'count') size = await readCount(res, o.max);
      else { try { await res.body?.cancel(); } catch (e) {} }
      return { status: res.status, final: cur, chain, headers: res.headers, text, size, ms: Date.now() - t0 };
    }
  } finally { clearTimeout(timer); }
}

const MX_PROVIDERS = [[/google(mail)?\.com$|googlemail/, 'Google Workspace'], [/outlook\.com$|protection\.outlook/, 'Microsoft 365'], [/zoho\./, 'Zoho Mail'], [/secureserver\.net$/, 'GoDaddy email'], [/titan\.email$/, 'Titan Mail'], [/mimecast/, 'Mimecast'], [/protonmail|proton\.ch/, 'Proton Mail'], [/yandex/, 'Yandex Mail'], [/hostinger/, 'Hostinger email'], [/emailsrvr\.com$/, 'Rackspace email'], [/mailgun/, 'Mailgun'], [/pphosted|ppe-hosted/, 'Proofpoint'], [/messagingengine\.com$/, 'Fastmail'], [/registrar-servers\.com$|privateemail\.com$/, 'Namecheap email'], [/mx\.cloudflare\.net$/, 'Cloudflare Email Routing']];
const NS_PROVIDERS = [[/cloudflare\.com$/, 'Cloudflare'], [/awsdns/, 'Amazon Route 53'], [/domaincontrol\.com$/, 'GoDaddy'], [/googledomains\.com$|google\.com$/, 'Google Cloud DNS'], [/registrar-servers\.com$/, 'Namecheap'], [/dns-parking\.com$|hostinger/, 'Hostinger'], [/bluehost\.com$/, 'Bluehost'], [/siteground\.net$/, 'SiteGround'], [/digitalocean\.com$/, 'DigitalOcean'], [/vercel-dns\.com$/, 'Vercel'], [/nsone\.net$/, 'NS1'], [/azure-dns/, 'Azure DNS'], [/wixdns\.net$/, 'Wix'], [/squarespacedns|squarespace/, 'Squarespace'], [/hostgator\.com$/, 'HostGator'], [/dreamhost\.com$/, 'DreamHost'], [/ovh\.net$/, 'OVHcloud'], [/hetzner/, 'Hetzner'], [/name\.com$/, 'Name.com'], [/porkbun\.com$/, 'Porkbun'], [/dnsimple\.com$/, 'DNSimple'], [/ultradns/, 'UltraDNS'], [/akam/, 'Akamai']];
const VERIFY = [[/^google-site-verification=/, 'Google Search Console'], [/^facebook-domain-verification=/, 'Facebook / Meta'], [/^MS=/, 'Microsoft 365'], [/^apple-domain-verification=/, 'Apple'], [/^atlassian-domain-verification=/, 'Atlassian'], [/^stripe-verification=/, 'Stripe'], [/^zoho-verification=/, 'Zoho'], [/^pinterest-site-verification=/, 'Pinterest'], [/^yandex-verification:/, 'Yandex'], [/^hubspot/i, 'HubSpot'], [/^docusign=/, 'DocuSign'], [/^adobe-idp-site-verification=/, 'Adobe'], [/^shopify/i, 'Shopify'], [/^_?globalsign/i, 'GlobalSign'], [/^brevo-code:|^sendinblue-code:/, 'Brevo'], [/^mailru-verification/, 'Mail.ru'], [/^openai-domain-verification=/, 'OpenAI'], [/^klaviyo/i, 'Klaviyo']];
function provider(list, names) { for (const n of names) for (const [re, label] of list) if (re.test(String(n).toLowerCase().replace(/\.$/, ''))) return label; return null; }

async function dnsInfo(host) {
  const apex = host.replace(/^www\./, '');
  const q = (fn, name) => within(fn.call(dns, name).catch(() => []), 5000, []);
  const [a, aaaa, mx, ns, txt, dmarc, caa, cname] = await Promise.all([
    q(dns.resolve4, host), q(dns.resolve6, host), q(dns.resolveMx, apex), q(dns.resolveNs, apex),
    q(dns.resolveTxt, apex), q(dns.resolveTxt, '_dmarc.' + apex), q(dns.resolveCaa, apex), q(dns.resolveCname, host)
  ]);
  const txtFlat = txt.map(r => r.join(''));
  const dmarcRec = dmarc.map(r => r.join('')).find(t => /^v=DMARC1/i.test(t)) || null;
  const spf = txtFlat.find(t => /^v=spf1/i.test(t)) || null;
  const mxSorted = mx.slice().sort((x, y) => x.priority - y.priority);
  return {
    apex, a, aaaa, cname,
    mx: mxSorted.map(m => ({ host: m.exchange, priority: m.priority })),
    ns,
    mailProvider: provider(MX_PROVIDERS, mxSorted.map(m => m.exchange)),
    dnsProvider: provider(NS_PROVIDERS, ns),
    spf, spfStrict: spf ? (/-all\b/.test(spf) ? 'fail (-all)' : /~all\b/.test(spf) ? 'softfail (~all)' : /\?all\b/.test(spf) ? 'neutral (?all)' : /\+all\b/.test(spf) ? 'pass (+all)' : 'no all rule') : null,
    dmarc: dmarcRec, dmarcPolicy: dmarcRec ? ((dmarcRec.match(/;\s*p=(\w+)/i) || [])[1] || 'none').toLowerCase() : null,
    caa: caa.map(c => (c.issue || c.issuewild || c.iodef || '')).filter(Boolean),
    verifications: Array.from(new Set(txtFlat.map(t => { for (const [re, label] of VERIFY) if (re.test(t)) return label; return null; }).filter(Boolean))),
    txtCount: txtFlat.length
  };
}

async function ipInfo(ip) {
  if (!ip) return null;
  try {
    const r = await within(fetch('https://ipwho.is/' + encodeURIComponent(ip) + '?fields=success,country,country_code,region,city,connection', { headers: { 'User-Agent': UA } }), 6000, null);
    if (!r || !r.ok) return null;
    const j = await r.json(); if (!j.success) return null;
    const c = j.connection || {};
    return { country: j.country, countryCode: j.country_code, region: j.region, city: j.city, asn: c.asn ? 'AS' + c.asn : null, org: c.org || c.isp || null, isp: c.isp || null };
  } catch (e) { return null; }
}

function tlsInfo(host) {
  return within(new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const sock = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false, ALPNProtocols: ['h2', 'http/1.1'], timeout: 8000 }, () => {
      const c = sock.getPeerCertificate(false) || {};
      const to = c.valid_to ? new Date(c.valid_to) : null;
      const san = String(c.subjectaltname || '').split(',').map(s => s.trim().replace(/^DNS:/, '')).filter(Boolean);
      finish({
        valid: sock.authorized, error: sock.authorized ? null : String(sock.authorizationError || ''),
        issuer: c.issuer ? (c.issuer.O || c.issuer.CN || null) : null, issuerCN: c.issuer ? c.issuer.CN || null : null,
        subject: c.subject ? c.subject.CN || null : null,
        validFrom: c.valid_from ? new Date(c.valid_from).toISOString() : null,
        validTo: to ? to.toISOString() : null,
        daysLeft: to ? Math.floor((to - Date.now()) / 86400000) : null,
        sanCount: san.length, san: san.slice(0, 12), wildcard: san.some(s => s.startsWith('*.')),
        protocol: sock.getProtocol(), cipher: (sock.getCipher() || {}).name || null,
        alpn: sock.alpnProtocol || null, keyBits: c.bits || null
      });
      sock.end();
    });
    sock.on('error', e => finish({ error: e.message }));
    sock.on('timeout', () => { sock.destroy(); finish({ error: 'TLS handshake timed out' }); });
  }), 9000, { error: 'TLS check timed out' });
}

async function variants(host) {
  const apex = host.replace(/^www\./, '');
  const list = ['http://' + apex + '/', 'http://www.' + apex + '/', 'https://' + apex + '/', 'https://www.' + apex + '/'];
  const out = await Promise.all(list.map(async u => {
    try { const r = await follow(u, { timeout: 9000 }); return { start: u, final: r.final, status: r.status, hops: r.chain.slice(0, -1).map(h => h.status) }; }
    catch (e) { return { start: u, error: e.name === 'AbortError' ? 'timed out' : (e.cause && e.cause.code) || e.message }; }
  }));
  const ok = out.filter(v => !v.error && v.status < 400);
  const norm = s => s.replace(/\/$/, '').toLowerCase();
  const finals = Array.from(new Set(ok.map(v => norm(v.final))));
  return {
    list: out,
    oneVersion: ok.length > 0 && finals.length === 1,
    finals,
    httpsForced: out.filter(v => v.start.startsWith('http:') && !v.error).every(v => v.final.startsWith('https:')),
    permanent: out.every(v => !v.hops || v.hops.every(s => s === 301 || s === 308)),
    temporary: out.some(v => v.hops && v.hops.some(s => s === 302 || s === 303 || s === 307))
  };
}

function attr(tag, name) {
  const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return m ? (m[2] || m[3] || m[4] || '').trim().replace(/&amp;/g, '&') : null;
}
function collect(html, base) {
  const seen = new Set(); const items = [];
  const add = (u, kind) => {
    if (!u || /^(data|blob|javascript|about):/i.test(u)) return;
    let abs; try { abs = new URL(u, base).href.split('#')[0]; } catch (e) { return; }
    if (!/^https?:/.test(abs) || seen.has(abs)) return;
    seen.add(abs); items.push({ url: abs, kind });
  };
  (html.match(/<script\b[^>]*\bsrc\s*=[^>]*>/gi) || []).forEach(t => add(attr(t, 'src'), 'script'));
  (html.match(/<link\b[^>]*>/gi) || []).forEach(t => {
    const rel = (attr(t, 'rel') || '').toLowerCase(), as = (attr(t, 'as') || '').toLowerCase();
    if (/\bstylesheet\b/.test(rel)) add(attr(t, 'href'), 'css');
    else if (/preload/.test(rel) && as === 'font') add(attr(t, 'href'), 'font');
    else if (/preload/.test(rel) && as === 'script') add(attr(t, 'href'), 'script');
    else if (/preload/.test(rel) && as === 'style') add(attr(t, 'href'), 'css');
  });
  let imgs = 0;
  (html.match(/<img\b[^>]*>/gi) || []).forEach(t => {
    if (imgs >= 30) return;
    const s = attr(t, 'src'); const d = attr(t, 'data-src') || attr(t, 'data-lazy-src');
    const pick = d && (!s || /^data:/i.test(s)) ? d : s;
    if (pick && !/^data:/i.test(pick)) { add(pick, 'image'); imgs++; }
  });
  return items.slice(0, 70);
}
function kindOf(item, type) {
  const t = (type || '').toLowerCase();
  if (/javascript|ecmascript/.test(t)) return 'script';
  if (/text\/css/.test(t)) return 'css';
  if (/^image\//.test(t)) return 'image';
  if (/font|woff|ttf|otf/.test(t)) return 'font';
  return item.kind;
}
function maxAge(cc) {
  if (!cc) return null;
  if (/no-store|no-cache/i.test(cc)) return 0;
  const m = cc.match(/(?:s-maxage|max-age)\s*=\s*(\d+)/i); return m ? +m[1] : null;
}

async function pageWeight(pageUrl, deadline) {
  const page = await follow(pageUrl, { body: 'text', timeout: 12000 });
  const html = page.text || '';
  const host = new URL(page.final).hostname.replace(/^www\./, '');
  const items = collect(html, page.final);
  const results = []; let i = 0;
  async function worker() {
    while (i < items.length) {
      const it = items[i++];
      if (Date.now() > deadline) { results.push(Object.assign({}, it, { skipped: true })); continue; }
      try {
        const r = await follow(it.url, { body: 'count', timeout: 8000, max: 8 * 1024 * 1024 });
        const type = r.headers.get('content-type') || '';
        const len = r.headers.get('content-length');
        const enc = r.headers.get('content-encoding');
        results.push({ url: it.url, kind: kindOf(it, type), status: r.status, type: type.split(';')[0], size: r.size, transfer: enc && len ? +len : (len ? +len : r.size), encoding: enc || null, cache: r.headers.get('cache-control') || null, maxAge: maxAge(r.headers.get('cache-control')), ms: r.ms, third: new URL(r.final).hostname.replace(/^www\./, '') !== host });
      } catch (e) { results.push({ url: it.url, kind: it.kind, error: e.name === 'AbortError' ? 'timed out' : (e.cause && e.cause.code) || e.message }); }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  const ok = results.filter(r => !r.error && !r.skipped && r.status < 400);
  const by = {};
  ['script', 'css', 'image', 'font', 'other'].forEach(k => { by[k] = { count: 0, size: 0, transfer: 0 }; });
  ok.forEach(r => { const k = by[r.kind] ? r.kind : 'other'; by[k].count++; by[k].size += r.size || 0; by[k].transfer += r.transfer || 0; });
  const htmlSize = html.length;
  const total = ok.reduce((a, r) => a + (r.transfer || 0), 0) + (+page.headers.get('content-length') || htmlSize);
  return {
    html: { status: page.status, size: htmlSize, encoding: page.headers.get('content-encoding') || null, cache: page.headers.get('cache-control') || null },
    found: items.length, checked: results.filter(r => !r.skipped).length,
    skipped: results.filter(r => r.skipped).length,
    byKind: by, total,
    thirdParty: { count: ok.filter(r => r.third).length, transfer: ok.filter(r => r.third).reduce((a, r) => a + (r.transfer || 0), 0), hosts: Array.from(ok.filter(r => r.third).reduce((m, r) => { const h = new URL(r.url).hostname; m.set(h, (m.get(h) || 0) + (r.transfer || 0)); return m; }, new Map())).sort((x, y) => y[1] - x[1]).slice(0, 10) },
    largest: ok.slice().sort((x, y) => (y.transfer || 0) - (x.transfer || 0)).slice(0, 10).map(r => ({ url: r.url, kind: r.kind, transfer: r.transfer, size: r.size, type: r.type })),
    broken: results.filter(r => !r.error && r.status >= 400).map(r => ({ url: r.url, kind: r.kind, status: r.status })),
    failed: results.filter(r => r.error).map(r => ({ url: r.url, kind: r.kind, error: r.error })),
    uncompressed: ok.filter(r => (r.kind === 'script' || r.kind === 'css') && !r.encoding && (r.size || 0) > 2048).map(r => ({ url: r.url, size: r.size })),
    shortCache: ok.filter(r => !r.third && r.maxAge !== null && r.maxAge < 7 * 86400 || !r.third && r.maxAge === null && !/immutable/.test(r.cache || '')).map(r => ({ url: r.url, cache: r.cache })).slice(0, 30),
    bigImages: ok.filter(r => r.kind === 'image' && (r.transfer || 0) > 200 * 1024).map(r => ({ url: r.url, transfer: r.transfer, type: r.type })),
    imageTypes: ok.filter(r => r.kind === 'image').reduce((m, r) => { const t = (r.type || 'unknown').replace('image/', ''); m[t] = (m[t] || 0) + 1; return m; }, {})
  };
}

async function green(host) {
  try {
    const r = await within(fetch('https://api.thegreenwebfoundation.org/api/v3/greencheck/' + encodeURIComponent(host), { headers: { 'User-Agent': UA } }), 6000, null);
    if (!r || !r.ok) return null;
    const j = await r.json();
    return { green: !!j.green, hostedBy: j.hosted_by || null };
  } catch (e) { return null; }
}

async function probe(url) {
  try { const r = await follow(url, { timeout: 7000 }); return { status: r.status, final: r.final, type: (r.headers.get('content-type') || '').split(';')[0] }; }
  catch (e) { return { error: e.name === 'AbortError' ? 'timed out' : e.message }; }
}

async function deep(input) {
  let s = String(input || '').trim();
  if (!s) throw httpErr(400, 'Enter a URL.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u; try { u = new URL(s); } catch (e) { throw httpErr(400, 'That does not look like a valid URL.'); }
  if (!/\./.test(u.hostname) || isPrivateHost(u.hostname)) throw httpErr(400, 'That address cannot be checked.');
  const host = u.hostname.toLowerCase();
  const t0 = Date.now();
  const d = await dnsInfo(host);
  if (!d.a.length && !d.aaaa.length && !d.cname.length) throw httpErr(404, 'The domain has no DNS address records.');
  if (d.a.some(isPrivateIP) || d.aaaa.some(isPrivateIP)) throw httpErr(400, 'That address points to a private network.');
  const origin = u.protocol + '//' + u.host;
  const rnd = 'sxa-404-check-' + Math.random().toString(36).slice(2, 10);
  const [ip, cert, vars, weight, gr, soft404, favicon, securityTxt] = await Promise.all([
    ipInfo(d.a[0] || d.aaaa[0]),
    tlsInfo(host),
    variants(host),
    pageWeight(u.href, Date.now() + 26000).catch(e => ({ error: e.message })),
    green(host),
    probe(origin + '/' + rnd),
    probe(origin + '/favicon.ico'),
    probe(origin + '/.well-known/security.txt')
  ]);
  return { url: u.href, host, ms: Date.now() - t0, dns: d, hosting: ip, tls: cert, redirects: vars, weight, green: gr, soft404, files: { favicon, securityTxt } };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  try {
    const out = await deep(req.query.url);
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(e.status || 500).json({ code: 'sxa_error', message: e.message || 'Unexpected error.' });
  }
};

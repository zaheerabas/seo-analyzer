# SEO Analyzer

Free on-page SEO audit tool. Enter a URL (and optionally a focus keyword) and get a scored report covering meta tags, headings, content, links, images, social tags, structured data, crawlability, performance, security and traffic, with fixes listed for each issue.

**Live:** https://zaheerabas.github.io/seo-analyzer/ · mirror: https://seo-analyzer-nine-iota.vercel.app/

No sign-up, no API key needed for the core audit. Pages are fetched server-side, so the report sees the same HTML a search engine crawler does.

## What it checks

| Section | Checks |
| --- | --- |
| **Overview** | Overall SEO score, issue list grouped as Good / Needs work / Poor, "fix these first" list |
| **Focus keyword** | Optional target keyword: exact-phrase checks in title (and how close to the start), meta description, H1, H2/H3, URL slug, first 100 words, image alt text and og:title, plus uses, density and a keyword score |
| **AI search readiness** | Whether 17 AI and search crawlers (OAI-SearchBot, GPTBot, ChatGPT-User, Claude-SearchBot, ClaudeBot, PerplexityBot, Googlebot, Google-Extended, Bingbot, Applebot, CCBot and more) are allowed by robots.txt for this URL, `llms.txt`, author and date signals, entity and FAQ schema, question-style headings, lists and tables, and whether content is in the HTML or only rendered by JavaScript |
| **Google preview & snippet editor** | Desktop and mobile result previews; edit the title and description live with pixel-width meters (600 px / 920 px), then copy the HTML tags |
| **Compare** | Run a competitor URL side by side: scores, every category, content length, headings, links, images, schema, speed, focus keyword, and the terms they use that your page doesn't (content gaps) |
| **Meta** | Title and meta description length, meta keywords, canonical URL, robots meta, viewport, language, charset, favicon, hreflang tags |
| **Headings** | H1 count and content, full H1–H6 outline, skipped levels |
| **Content & keywords** | Word count, readability, top keywords with counts and density, first 100 words, text-to-HTML ratio |
| **Links** | Internal and external links, anchor text, nofollow / sponsored / UGC attributes, empty anchors |
| **Images** | Missing alt text, missing dimensions, lazy loading, image formats |
| **Social** | Open Graph and Twitter Card tags, share preview, linked social profiles |
| **Schema** | JSON-LD / microdata types found, missing recommended properties per type |
| **Crawling & indexing** | HTTP status, redirect chain, robots.txt rules, X-Robots-Tag, XML sitemap (URL count, last-modified dates, recent updates), ads.txt, llms.txt |
| **Performance** | Response time, TTFB, page size, caching and compression headers, Google PageSpeed scores (performance, SEO, accessibility, best practices) and Core Web Vitals (LCP, CLS, INP) for mobile and desktop |
| **Security** | HTTPS, HSTS, Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, mixed content |
| **Technical** | Detected stack and tools (WordPress, Elementor, WooCommerce, Shopify, Next.js, Rank Math, Cloudflare, Google Tag Manager, Meta Pixel, Hotjar and more) |
| **Traffic & popularity** | Tranco rank and history, domain age and registrar (RDAP), Wayback Machine history; with a Semrush key: monthly visits, top countries, trend and top organic keywords |
| **Earnings estimate** | AdSense revenue scenarios from monthly pageviews and page RPM |
| **Page weight** | Downloads the scripts, stylesheets, fonts and images the page references and reports total size by type, the largest files, broken files, uncompressed files, short browser caching and third-party share |
| **Hosting, DNS and SSL** | Server location and network, DNS and email providers, SPF and DMARC, CAA, SSL issuer and expiry, TLS version, HTTP/2, how http/https/www versions redirect, soft-404 behaviour, favicon and security.txt, green hosting |
| **Site crawl** | Crawls up to 50 pages of the site, reports status codes, depth, load times, content length and broken internal/external links with the pages that link to them |

## Features

- **Share a report:** "Copy share link", or add `?seo-url=example.com&seo-kw=your+keyword` to the page URL to run a check automatically
- **Export:** text report, raw JSON, CSV of all checks, CSV of the site crawl (pages and broken links), print / save as PDF, copy the issue list
- **Recent checks:** the last 8 URLs and keywords are kept in the browser (localStorage) for one-click re-runs
- **Layouts:** Report, Dashboard and Tabs views, plus dark mode
- **Mobile-friendly** layout

## How it works

The front end (`index.html`) is a single static page with no build step and no external dependencies. Browsers can't fetch other sites directly (CORS), so all fetching goes through small serverless functions:

| Endpoint | Purpose |
| --- | --- |
| `api/fetch.js` → `/api/fetch?url=` | Fetches the page plus robots.txt, ads.txt, llms.txt and sitemap. Follows up to 5 redirects, 3 MB / 15 s limit, returns HTML, headers, timing and redirect chain |
| `api/crawl.js` → `/api/crawl?url=&limit=` | Breadth-first site crawl, 5–50 pages (default 30), 6 requests in parallel, checks broken links |
| `api/psi.js` → `/api/psi?url=&strategy=mobile\|desktop` | Google PageSpeed Insights proxy, results cached 6 hours |
| `api/traffic.js` → `/api/traffic?domain=` | Tranco, RDAP and Wayback data; Semrush when a key is set |
| `api/deep.js` → `/api/deep?url=` | DNS, SSL certificate, redirects, server location (ipwho.is), green hosting (Green Web Foundation) and page-weight measurements |

All fetchers block private and local addresses (SSRF protection) and identify themselves with the `SXA-SEO-Analyzer/1.0` user agent.

## Deploy

### Vercel (recommended)

1. Import this repo in Vercel. No build settings needed; `vercel.json` sets function timeouts.
2. Optional environment variables:
   - `PSI_API_KEY`: free Google Cloud API key for PageSpeed Insights, so you aren't limited by Google's shared keyless quota
   - `SEMRUSH_API_KEY`: enables visit estimates, countries, trend and keywords in the Traffic section

### GitHub Pages

The static page can be served from GitHub Pages; it calls the Vercel functions for fetching.

### Cloudflare Worker (backup fetcher)

`cloudflare/worker.js` is the same fetcher as a Cloudflare Worker. Paste it into a new Worker and call `https://<worker>.workers.dev/?url=example.com`.

### WordPress / Elementor

1. Paste `wordpress/elementor-widget.html` into an Elementor **HTML** widget.
2. Add `wordpress/sxa-seo-analyzer-endpoint.php` with the Code Snippets plugin or in your theme's `functions.php`. It registers `/wp-json/sxa/v1/fetch`, which fetches pages from your own server (rate-limited per visitor, SSRF-safe).
3. If the snippet isn't installed, the widget falls back to the Vercel fetcher.

CSS classes are prefixed `sxa-` so the widget doesn't clash with theme styles.

## Project structure

```
index.html                              Standalone analyzer page
api/fetch.js                            Page + robots/sitemap fetcher
api/crawl.js                            Site crawler and broken-link checker
api/psi.js                              PageSpeed Insights proxy
api/traffic.js                          Traffic and domain data
api/deep.js                             Hosting, DNS, SSL, redirects and page weight
cloudflare/worker.js                    Fetcher as a Cloudflare Worker
wordpress/elementor-widget.html         Elementor HTML widget version
wordpress/sxa-seo-analyzer-endpoint.php WordPress REST endpoint
vercel.json                             Function timeouts
```

## Limits

- Analyzes the HTML returned by the server; content rendered only by JavaScript after load may be missed.
- Sites behind bot protection (Cloudflare challenge, login walls) may block the fetcher.
- PageSpeed results without `PSI_API_KEY` share Google's public quota and can fail at busy times.
- Traffic estimates without Semrush are popularity signals (rank, age, archive history), not visit counts.

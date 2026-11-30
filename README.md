# SEO Analyzer

Enter a page URL and get an on-page SEO report: score, Google preview, meta tags, headings, keywords, links, images, Open Graph/Twitter tags, structured data, robots.txt, sitemap and performance basics.

- **Live:** https://zaheerabas.github.io/seo-analyzer/ (also https://seo-analyzer-nine-iota.vercel.app/). Pages are fetched server-side by `api/fetch.js` (Vercel function). `cloudflare/worker.js` is the same fetcher as a Cloudflare Worker, for use as a backup.
- **WordPress / Elementor:** `wordpress/elementor-widget.html` goes in an Elementor HTML widget, and `wordpress/sxa-seo-analyzer-endpoint.php` goes in Code Snippets or `functions.php`. The endpoint fetches pages server-side (rate-limited, SSRF-safe) for full results. The widget falls back to the Vercel fetcher if the snippet isn't installed.

Add `?seo-url=example.com` to the page URL to run a check automatically.

# SEO Analyzer

Enter a page URL and get an on-page SEO report: score, Google preview, meta tags, headings, keywords, links, images, Open Graph/Twitter tags, structured data, robots.txt, sitemap and performance basics.

- **Live (GitHub Pages):** `index.html`. GitHub Pages can't run server code, so it fetches pages through the public allorigins.win proxy. HTTP headers and compression aren't checked in this mode.
- **WordPress / Elementor:** `wordpress/elementor-widget.html` goes in an Elementor HTML widget, and `wordpress/sxa-seo-analyzer-endpoint.php` goes in Code Snippets or `functions.php`. The endpoint fetches pages server-side (rate-limited, SSRF-safe) for full results.

Add `?seo-url=example.com` to the page URL to run a check automatically.

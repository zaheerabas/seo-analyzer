<?php
/**
 * SXA SEO Analyzer — server-side fetch endpoint.
 * Add with the Code Snippets plugin (Run everywhere) or paste into the child theme's functions.php
 * (without the opening <?php line if the file already has one).
 *
 * Endpoint: /wp-json/sxa/v1/fetch?url=https://example.com
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'sxa/v1', '/fetch', array(
		'methods'             => 'GET',
		'permission_callback' => '__return_true',
		'callback'            => 'sxa_fetch_handler',
		'args'                => array(
			'url' => array( 'required' => true, 'type' => 'string' ),
		),
	) );
} );

function sxa_fetch_handler( WP_REST_Request $req ) {
	// Rate limit: 20 requests per minute per IP.
	$ip   = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '0';
	$key  = 'sxa_rl_' . md5( $ip );
	$hits = (int) get_transient( $key );
	if ( $hits >= 20 ) {
		return new WP_Error( 'sxa_rate', 'Too many requests. Try again in a minute.', array( 'status' => 429 ) );
	}
	set_transient( $key, $hits + 1, MINUTE_IN_SECONDS );

	$url = trim( (string) $req->get_param( 'url' ) );
	if ( ! preg_match( '#^https?://#i', $url ) ) {
		$url = 'https://' . $url;
	}
	$url = esc_url_raw( $url, array( 'http', 'https' ) );
	// wp_http_validate_url blocks localhost and private IP ranges (SSRF protection).
	if ( ! $url || ! wp_http_validate_url( $url ) ) {
		return new WP_Error( 'sxa_url', 'Invalid or disallowed URL.', array( 'status' => 400 ) );
	}

	$ua   = 'Mozilla/5.0 (compatible; SXA-SEO-Analyzer/1.0; +' . home_url( '/' ) . ')';
	$args = array(
		'timeout'             => 15,
		'redirection'         => 5,
		'reject_unsafe_urls'  => true,
		'limit_response_size' => 3 * MB_IN_BYTES,
		'user-agent'          => $ua,
		'headers'             => array(
			'Accept'          => 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
			'Accept-Language' => 'en-US,en;q=0.9',
		),
	);

	$t0  = microtime( true );
	$res = wp_safe_remote_get( $url, $args );
	$ms  = (int) round( ( microtime( true ) - $t0 ) * 1000 );

	if ( is_wp_error( $res ) ) {
		return new WP_Error( 'sxa_fetch', 'Could not reach the site: ' . $res->get_error_message(), array( 'status' => 502 ) );
	}

	// Final URL and redirect count.
	$final     = $url;
	$redirects = 0;
	$chain     = array();
	if ( isset( $res['http_response'] ) && is_object( $res['http_response'] ) && method_exists( $res['http_response'], 'get_response_object' ) ) {
		$obj = $res['http_response']->get_response_object();
		if ( ! empty( $obj->url ) ) {
			$final = $obj->url;
		}
		if ( isset( $obj->history ) && is_array( $obj->history ) ) {
			$redirects = count( $obj->history );
			foreach ( $obj->history as $hop ) {
				$chain[] = array( 'url' => isset( $hop->url ) ? $hop->url : '', 'status' => isset( $hop->status_code ) ? (int) $hop->status_code : 0 );
			}
		}
	}

	// Selected response headers.
	$want = array( 'content-type', 'content-encoding', 'cache-control', 'x-robots-tag', 'server', 'strict-transport-security', 'x-frame-options', 'x-content-type-options', 'content-security-policy', 'last-modified', 'etag', 'vary', 'x-powered-by', 'x-cache', 'cf-cache-status', 'x-litespeed-cache', 'age', 'referrer-policy', 'permissions-policy', 'x-xss-protection', 'link', 'content-language', 'x-generator' );
	$raw  = wp_remote_retrieve_headers( $res );
	$out  = array();
	foreach ( $want as $h ) {
		$v = isset( $raw[ $h ] ) ? $raw[ $h ] : null;
		if ( null !== $v && '' !== $v ) {
			$out[ $h ] = is_array( $v ) ? implode( ', ', $v ) : (string) $v;
		}
	}

	$body = (string) wp_remote_retrieve_body( $res );
	$size = strlen( $body );
	$body = sxa_to_utf8( $body, isset( $out['content-type'] ) ? $out['content-type'] : '' );

	// robots.txt and sitemaps.
	$p      = wp_parse_url( $final );
	$origin = $p['scheme'] . '://' . $p['host'] . ( isset( $p['port'] ) ? ':' . $p['port'] : '' );
	$small  = array( 'timeout' => 8, 'redirection' => 3, 'reject_unsafe_urls' => true, 'user-agent' => $ua );

	$robots = array( 'found' => false, 'content' => '' );
	$rr     = wp_safe_remote_get( $origin . '/robots.txt', $small + array( 'limit_response_size' => 512 * KB_IN_BYTES ) );
	if ( ! is_wp_error( $rr ) && 200 === (int) wp_remote_retrieve_response_code( $rr ) ) {
		$rb = (string) wp_remote_retrieve_body( $rr );
		if ( '' !== trim( $rb ) && ! preg_match( '/<html/i', $rb ) ) {
			$robots = array( 'found' => true, 'content' => sxa_to_utf8( substr( $rb, 0, 20000 ), '' ) );
		}
	}

	$sitemaps = array();
	if ( $robots['found'] && preg_match_all( '/^\s*sitemap\s*:\s*(\S+)/im', $robots['content'], $m ) ) {
		$sitemaps = array_values( array_unique( array_map( 'esc_url_raw', $m[1] ) ) );
	}
	if ( empty( $sitemaps ) ) {
		foreach ( array( '/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml' ) as $path ) {
			$sr = wp_safe_remote_get( $origin . $path, $small + array( 'limit_response_size' => 4 * KB_IN_BYTES ) );
			if ( ! is_wp_error( $sr ) && 200 === (int) wp_remote_retrieve_response_code( $sr ) && preg_match( '/<(urlset|sitemapindex)/i', (string) wp_remote_retrieve_body( $sr ) ) ) {
				$sitemaps[] = $origin . $path;
				break;
			}
		}
	}

	$sitemap_info = null;
	if ( ! empty( $sitemaps ) ) {
		$first = sxa_read_sitemap( $sitemaps[0], $small, 5 * MB_IN_BYTES );
		if ( $first ) {
			$url_count = $first['index'] ? 0 : count( $first['locs'] );
			$mods      = $first['index'] ? array() : $first['mods'];
			$read      = 0;
			if ( $first['index'] ) {
				foreach ( array_slice( $first['locs'], 0, 10 ) as $kid ) {
					$k = sxa_read_sitemap( $kid, $small, 3 * MB_IN_BYTES );
					if ( $k ) {
						$read++;
						$url_count += count( $k['locs'] );
						$mods       = array_merge( $mods, $k['mods'] );
					}
				}
				if ( empty( $mods ) ) {
					$mods = $first['mods'];
				}
			}
			$now   = time();
			$times = array_filter( array_map( 'strtotime', $mods ), function ( $t ) use ( $now ) { return $t && $t <= $now + 86400; } );
			$sitemap_info = array(
				'url'            => $sitemaps[0],
				'type'           => $first['index'] ? 'index' : 'urlset',
				'count'          => count( $first['locs'] ),
				'url_count'      => $url_count,
				'children_total' => $first['index'] ? count( $first['locs'] ) : 0,
				'children_read'  => $read,
				'newest'         => $times ? gmdate( 'c', max( $times ) ) : null,
				'oldest'         => $times ? gmdate( 'c', min( $times ) ) : null,
				'recent30'       => count( array_filter( $times, function ( $t ) use ( $now ) { return $now - $t < 30 * 86400; } ) ),
				'recent90'       => count( array_filter( $times, function ( $t ) use ( $now ) { return $now - $t < 90 * 86400; } ) ),
			);
		}
	}

	$ads_txt = array( 'found' => false );
	$ar      = wp_safe_remote_get( $origin . '/ads.txt', $small + array( 'limit_response_size' => 256 * KB_IN_BYTES ) );
	if ( ! is_wp_error( $ar ) && 200 === (int) wp_remote_retrieve_response_code( $ar ) ) {
		$at = (string) wp_remote_retrieve_body( $ar );
		if ( '' !== trim( $at ) && ! preg_match( '/<html/i', $at ) ) {
			$lines = array_values( array_filter( array_map( function ( $l ) { return trim( preg_replace( '/#.*/', '', $l ) ); }, preg_split( '/\r?\n/', $at ) ) ) );
			$g     = array_values( array_filter( $lines, function ( $l ) { return (bool) preg_match( '/^google\.com\s*,/i', $l ); } ) );
			$pubs  = array_slice( array_values( array_unique( array_map( function ( $l ) { $p = explode( ',', $l ); return isset( $p[1] ) ? trim( $p[1] ) : ''; }, $g ) ) ), 0, 5 );
			$ads_txt = array( 'found' => true, 'lines' => count( $lines ), 'google' => ! empty( $g ), 'pubs' => $pubs, 'content' => substr( $at, 0, 5000 ) );
		}
	}

	$llms_txt = array( 'found' => false );
	$lr       = wp_safe_remote_get( $origin . '/llms.txt', $small + array( 'limit_response_size' => 256 * KB_IN_BYTES ) );
	if ( ! is_wp_error( $lr ) && 200 === (int) wp_remote_retrieve_response_code( $lr ) ) {
		$lt = (string) wp_remote_retrieve_body( $lr );
		if ( '' !== trim( $lt ) && ! preg_match( '/<html/i', $lt ) ) {
			preg_match( '/^#\s+(.+)$/m', $lt, $lm );
			$llms_txt = array( 'found' => true, 'size' => strlen( $lt ), 'title' => isset( $lm[1] ) ? trim( $lm[1] ) : '', 'links' => preg_match_all( '/\]\(https?:[^)]+\)/', $lt ), 'content' => substr( $lt, 0, 3000 ) );
		}
	}

	$response = rest_ensure_response( array(
		'url'       => $url,
		'final_url' => $final,
		'status'    => (int) wp_remote_retrieve_response_code( $res ),
		'time_ms'   => $ms,
		'size'      => $size,
		'redirects' => $redirects,
		'redirect_chain' => $chain,
		'sitemap_info' => $sitemap_info,
		'headers'   => $out,
		'html'      => $body,
		'robots'    => $robots,
		'ads_txt'   => $ads_txt,
		'llms_txt'  => $llms_txt,
		'sitemaps'  => $sitemaps,
	) );
	$response->header( 'Cache-Control', 'no-store' );
	return $response;
}

function sxa_read_sitemap( $url, $args, $max ) {
	$r = wp_safe_remote_get( $url, $args + array( 'limit_response_size' => $max ) );
	if ( is_wp_error( $r ) || 200 !== (int) wp_remote_retrieve_response_code( $r ) ) {
		return null;
	}
	$x = (string) wp_remote_retrieve_body( $r );
	preg_match_all( '/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/i', $x, $l );
	preg_match_all( '/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i', $x, $m );
	return array( 'index' => (bool) preg_match( '/<sitemapindex/i', $x ), 'locs' => $l[1], 'mods' => $m[1] );
}

function sxa_to_utf8( $s, $content_type ) {
	if ( '' === $s ) {
		return $s;
	}
	if ( function_exists( 'mb_check_encoding' ) && mb_check_encoding( $s, 'UTF-8' ) ) {
		return $s;
	}
	$from = 'Windows-1252';
	if ( preg_match( '/charset=([\w-]+)/i', $content_type, $m ) ) {
		$from = $m[1];
	} elseif ( preg_match( '/<meta[^>]+charset=["\']?([\w-]+)/i', substr( $s, 0, 4096 ), $m ) ) {
		$from = $m[1];
	}
	if ( function_exists( 'mb_convert_encoding' ) ) {
		$conv = @mb_convert_encoding( $s, 'UTF-8', $from ); // phpcs:ignore
		if ( false !== $conv ) {
			return $conv;
		}
	}
	return wp_check_invalid_utf8( $s, true );
}

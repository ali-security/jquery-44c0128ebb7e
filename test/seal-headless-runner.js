/*
 * Headless runner for the jQuery QUnit suite (test/index.html).
 *
 * jQuery 1.11's own CI ran this suite only in real browsers via TestSwarm,
 * which is no longer reachable. This script loads the same test page in
 * headless Chrome (served by PHP's built-in server so the ajax PHP fixtures
 * work), prints one line per test, and ends with a per-module summary and
 * the total pass/fail counts. Exit code is non-zero when any test fails.
 *
 * Usage: node test/seal-headless-runner.js [baseUrl]
 *   baseUrl defaults to http://localhost:8000/test/index.html
 *   SEAL_CHROME_BIN overrides the browser binary (default: the Chromium
 *   build bundled with the installed puppeteer).
 */
/* jshint node: true, esversion: 8 */
"use strict";

var puppeteer;
try {
	puppeteer = require( "puppeteer" );
} catch ( e ) {
	puppeteer = require( "puppeteer-core" );
}

var url = process.argv[ 2 ] || "http://localhost:8000/test/index.html",
	timeoutMs = 30 * 60 * 1000;

( async function() {
	var launchOpts = {
		headless: true,
		args: [ "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage" ]
	};
	if ( process.env.SEAL_CHROME_BIN ) {
		launchOpts.executablePath = process.env.SEAL_CHROME_BIN;
	}

	var browser = await puppeteer.launch( launchOpts ),
		page,
		modules = {},
		failures = [],
		finished;

	console.log( "Browser: " + ( await browser.version() ) + "  URL: " + url );
	page = await browser.newPage();

	var resolveDone;
	finished = new Promise( function( resolve ) {
		resolveDone = resolve;
	} );
	await page.exposeFunction( "__sealDone", function( totals ) {
		resolveDone( totals );
	} );
	await page.exposeFunction( "__sealTestDone", function( t ) {
			var m = modules[ t.module ] || ( modules[ t.module ] = { passed: 0, failed: 0 } );
			if ( t.failed ) {
				m.failed++;
				failures.push( t );
				console.log( "FAIL " + t.module + " :: " + t.name +
					" (" + t.failed + " of " + t.total + " assertions failed)" );
				t.messages.forEach( function( msg ) {
					console.log( "    " + msg );
				} );
			} else {
				m.passed++;
				console.log( "PASS " + t.module + " :: " + t.name + " (" + t.total + " assertions)" );
			}
	} );

	await page.evaluateOnNewDocument( function() {
		if ( window.top !== window ) {
			return;
		}
		var real, pending = [];
		function hook( Q ) {
			Q.log( function( d ) {
				if ( !d.result ) {
					pending.push( ( d.message || "" ) +
						( "expected" in d ? " | expected: " + String( d.expected ) : "" ) +
						( "actual" in d ? " | actual: " + String( d.actual ) : "" ) );
				}
			} );
			Q.testDone( function( d ) {
				window.__sealTestDone( {
					module: d.module, name: d.name, failed: d.failed,
					passed: d.passed, total: d.total, messages: pending
				} );
				pending = [];
			} );
			Q.done( function( d ) {
				window.__sealDone( {
					failed: d.failed, passed: d.passed, total: d.total, runtime: d.runtime
				} );
			} );
		}
		Object.defineProperty( window, "QUnit", {
			configurable: true,
			get: function() { return real; },
			set: function( v ) {
				real = v;
				if ( v && v.testDone && !v.__sealHooked ) {
					v.__sealHooked = true;
					hook( v );
				}
			}
		} );
	} );

	page.on( "pageerror", function( err ) {
		console.log( "PAGE ERROR: " + err.message );
	} );

	var timer = setTimeout( function() {
		console.log( "TIMEOUT: suite did not finish within " + ( timeoutMs / 60000 ) + " minutes" );
		process.exit( 2 );
	}, timeoutMs );

	await page.goto( url );
	var totals = await finished;
	clearTimeout( timer );
	await browser.close();

	var names = Object.keys( modules ),
		testsPassed = 0,
		testsFailed = 0;

	console.log( "" );
	console.log( "==== jQuery QUnit summary (headless Chrome) ====" );
	names.forEach( function( n ) {
		testsPassed += modules[ n ].passed;
		testsFailed += modules[ n ].failed;
		console.log( "module " + n + ": " + modules[ n ].passed + " passed, " +
			modules[ n ].failed + " failed" );
	} );
	failures.forEach( function( t ) {
		console.log( "FAILED: " + t.module + " :: " + t.name );
	} );
	console.log( "Skipped tests: 0" );
	console.log( "Tests: " + testsPassed + " passed, " + testsFailed + " failed, " +
		( testsPassed + testsFailed ) + " total" );
	console.log( "Assertions: " + totals.passed + " passed, " + totals.failed + " failed, " +
		totals.total + " total (" + totals.runtime + " ms)" );

	process.exit( testsFailed || totals.failed ? 1 : 0 );
} )().catch( function( err ) {
	console.log( "RUNNER ERROR: " + ( err && err.stack || err ) );
	process.exit( 3 );
} );

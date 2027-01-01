// The page a visitor without a pass sees while the site is under pressure: the Turnstile widget, which most people
// pass without doing anything. Its answer goes to /api/shield/verify, which sets the pass, and the page reloads.

export const CHALLENGE_RETRY_AFTER_S = 30;

export const CHALLENGE_CSP = [
	"default-src 'none'",
	"script-src 'unsafe-inline' https://challenges.cloudflare.com",
	"frame-src https://challenges.cloudflare.com",
	"connect-src 'self'",
	"style-src 'unsafe-inline'",
	"base-uri 'none'",
	"form-action 'none'",
	"frame-ancestors 'none'",
].join("; ");

const attribute = (value: string) => value.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`);

export function challengePage(siteKey: string) {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Checking that you're a person</title>
<style>
	:root { color-scheme: light dark; }
	body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.5; background: Canvas; color: CanvasText; }
	main { max-width: 32rem; padding: 2rem 1.5rem; text-align: center; }
	h1 { font-size: 1.375rem; font-weight: 600; margin: 0 0 0.5rem; }
	p { margin: 0 0 1.5rem; opacity: 0.75; }
	.widget { min-height: 65px; display: flex; justify-content: center; }
	button { font: inherit; padding: 0.5rem 1rem; border-radius: 0.5rem; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: transparent; color: inherit; cursor: pointer; }
	[hidden] { display: none !important; }
</style>
</head>
<body>
<main>
	<h1>Checking that you're a person</h1>
	<p id="note">This site is very busy right now, so we're checking each new visitor. It usually takes a second.</p>
	<div class="widget" id="widget" data-sitekey="${attribute(siteKey)}"></div>
	<div id="failed" hidden>
		<p id="reason" role="alert"></p>
		<button type="button" id="retry">Try again</button>
	</div>
</main>
<script>
	(function () {
		var failed = document.getElementById("failed");
		var reason = document.getElementById("reason");
		var widgetId = null;
		function show(text) { reason.textContent = text; failed.hidden = false; }
		function fail() { show("We couldn't check that you're a person."); }
		// Reloads only once the browser sends the pass back. One that refuses cookies would come straight back here.
		function enter() {
			return fetch("/api/shield/verify", { credentials: "same-origin" }).then(function (response) {
				if (response.ok) location.reload();
				else show("Your browser didn't keep the cookie that remembers this check. Allow cookies for this site, then try again.");
			});
		}
		function verified(token) {
			fetch("/api/shield/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: token }), credentials: "same-origin" })
				.then(function (response) { return response.ok ? enter() : fail(); })
				.catch(fail);
		}
		window.onShieldLoad = function () {
			widgetId = turnstile.render("#widget", { sitekey: document.getElementById("widget").dataset.sitekey, callback: verified, "error-callback": fail, "expired-callback": fail });
		};
		function load() {
			var script = document.createElement("script");
			script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onShieldLoad&render=explicit";
			script.onerror = function () { script.remove(); fail(); };
			document.head.appendChild(script);
		}
		document.getElementById("retry").addEventListener("click", function () {
			failed.hidden = true;
			if (widgetId === null) load();
			else turnstile.reset(widgetId);
		});
		load();
	})();
</script>
<noscript><p>Turn on JavaScript and reload the page to continue.</p></noscript>
</body>
</html>`;
}

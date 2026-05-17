// =========================================================
// FurHire — OAuth landing page bootstrap
// ---------------------------------------------------------
// Runs after Google OAuth redirects the browser back to
// /oauth-landing.html. The auth JWT has already been set
// server-side as an httpOnly cookie (see server.js OAuth
// callback) — we don't see it or store it here.
//
// This script's only job:
//   1. Read `?user=<json>` from the URL.
//   2. Cache the user object in localStorage for UI
//      personalization (nav greeting, etc.).
//   3. Scrub the URL's query string via history.replaceState
//      so browser history doesn't preserve the user payload.
//   4. Redirect to the original destination (or /dashboard.html
//      as fallback).
//
// Extracted from an inline <script> so helmet's strict CSP
// (script-src 'self', no 'unsafe-inline') can stay on.
// =========================================================


/**
 * Page entry point — IIFE.
 *
 * Parses the `user` query param (a JSON-encoded user object
 * the server attached to the OAuth callback redirect), caches
 * it in localStorage for the nav greeting, removes the param
 * from history so the user payload doesn't linger, and
 * redirects to the original destination (or the dashboard).
 *
 * On any failure (missing param, invalid JSON), updates the
 * page heading + paragraph to surface the error rather than
 * silently freezing on the spinner.
 */
(function bootstrapOauthLanding() {
  const params = new URLSearchParams(window.location.search);
  const userJson = params.get("user");
  const titleEl = document.querySelector("h1");
  const messageEl = document.querySelector("main p");

  if (!userJson) {
    showError(titleEl, messageEl, "Login failed", "No user payload received. Please try again.");
    return;
  }

  try {
    const user = JSON.parse(userJson);
    cacheUser(user);

    const dest = popPostLoginRedirect();

    // Remove the ?user=... query so it doesn't linger in browser
    // history or Referer headers before the redirect. Use the
    // current pathname so this works whether the app is mounted
    // at root or under a subdirectory.
    window.history.replaceState(null, "", window.location.pathname);
    window.location.replace(dest);
  } catch (e) {
    showError(titleEl, messageEl, "Something went wrong",
              (e && e.message) || "Unable to parse session payload.");
  }
})();


/**
 * Persist the cached user object to localStorage. Wrapped in
 * try/catch because Safari private mode and quota-exceeded
 * errors can throw — we'd rather still complete the redirect
 * than abort the login on a localStorage failure.
 *
 * @param {object} user — sanitized user object from the server
 */
function cacheUser(user) {
  try {
    const keys = window.FURHIRE_CONFIG.STORAGE;
    localStorage.setItem(keys.USER, JSON.stringify(user));
  } catch (_) {}
}


/**
 * Read (and clear) the post-login redirect destination saved
 * earlier by utils.js#requireAuth when the user hit a guarded
 * page while signed out. Falls back to dashboard.html if no
 * redirect was queued or sessionStorage is unavailable.
 *
 * @returns {string} URL to navigate to after login
 */
function popPostLoginRedirect() {
  try {
    const saved = sessionStorage.getItem("furhire_redirect_after_login");
    if (saved) {
      sessionStorage.removeItem("furhire_redirect_after_login");
      return saved;
    }
  } catch (_) {}
  return "dashboard.html";
}


/**
 * Update the spinner card to surface a failure state.
 * No-op if either element is missing (e.g. the HTML was
 * customized without keeping the assumed structure).
 *
 * @param {HTMLElement|null} titleEl
 * @param {HTMLElement|null} messageEl
 * @param {string} title
 * @param {string} message
 */
function showError(titleEl, messageEl, title, message) {
  if (titleEl) titleEl.textContent = title;
  if (messageEl) messageEl.textContent = message;
}

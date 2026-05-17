// =========================================================
// FurHire — Login page error handler
// ---------------------------------------------------------
// Extracted from an inline <script> in login.html so helmet's
// strict CSP can stay on (no `unsafe-inline` in script-src).
// Reads `?error=…` from the URL and surfaces a friendly message
// in the form error area.
// =========================================================


/**
 * Map of server-emitted error codes to user-friendly text.
 * The OAuth callback redirects here on failure with one of
 * these codes in the `error` query parameter; anything not
 * listed falls through to a generic message.
 *
 * @type {Object<string, string>}
 */
const FRIENDLY_ERRORS = {
  "auth_failed":                  "Google sign-in failed. Please try again.",
  "login_failed":                 "Sign-in failed. Please try again.",
  "Account suspended":            "Your account has been suspended.",
  "Lafayette account required":   "Only @lafayette.edu Google accounts can sign in.",
  "Email not verified by Google": "Google has not verified this email address yet."
};


/**
 * Page entry point — IIFE so we don't leak globals. Reads the
 * `error` query param, looks up a friendly message, and writes
 * it into the OAuth-error banner. textContent (not innerHTML)
 * makes this XSS-safe even if the URL contains malicious input.
 */
(function showOauthError() {
  const err = new URLSearchParams(window.location.search).get("error");
  if (!err) return;
  const el = document.getElementById("oauth-error");
  if (!el) return;

  el.textContent = FRIENDLY_ERRORS[err] || "Sign-in error: " + err;
  el.classList.add("show");
})();


/**
 * Surface a "Skip OAuth" link to the demo-login page when the
 * server reports FURHIRE_DEMO_MODE=true. Silent when the flag
 * is off so the production sign-in screen stays clean.
 */
(function showDemoLoginLink() {
  fetch("/api/_demo_mode", { credentials: "include" })
    .then((res) => res.json())
    .then((flag) => {
      if (!flag || !flag.enabled) return;
      const el = document.getElementById("demo-login-link");
      if (el) el.style.display = "";
    })
    .catch(() => { /* flag endpoint missing → leave the link hidden */ });
})();

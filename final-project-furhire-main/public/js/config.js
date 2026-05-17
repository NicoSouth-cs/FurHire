// =========================================================
// FurHire — Frontend config
// ---------------------------------------------------------
// Single place to toggle frontend behaviour. Every page loads
// this first (before api.js), so the moment api.js runs it
// sees the correct mode.
//
// MOCK_MODE:
//   true  → FurHireAPI is backed by localStorage (offline demo).
//   false → FurHireAPI hits the Express backend at API_BASE_URL.
//
// STORAGE keys are centralized so we can rename them without
// grepping the codebase.
// =========================================================

/**
 * Global frontend configuration object, attached to `window`
 * so every other page-script can read it without import wiring.
 *
 * @typedef  {Object} FurHireConfig
 * @property {boolean} MOCK_MODE     — true → use FurHireMockAPI; false → hit the real backend
 * @property {string}  API_BASE_URL  — prefix for every fetch() call from api.js
 * @property {{USER: string, MOCK_DB: string}} STORAGE — localStorage key names
 *
 * @type {FurHireConfig}
 */
window.FURHIRE_CONFIG = {
  // Real backend by default (server.js). Set to `true` to run
  // the frontend against the localStorage mock in mock-api.js.
  MOCK_MODE: false,

  // Base URL for the JSON API. Same-origin when served by
  // server.js ("/api" resolves relative to whatever host the
  // frontend was loaded from).
  API_BASE_URL: "/api",

  // localStorage key names for the cached user + mock DB.
  // The auth token is NOT in localStorage — it's an httpOnly
  // cookie set by the OAuth callback. Only the user object is
  // cached client-side, for UI personalization (nav greeting).
  // Centralized so renames only touch this file.
  STORAGE: {
    USER:    "furhire_user",       // JSON-serialized user object (UI only)
    MOCK_DB: "furhire_mock_db_v2"  // mock-api.js full-state blob
  }
};

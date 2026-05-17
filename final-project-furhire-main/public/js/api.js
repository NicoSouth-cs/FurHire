// =========================================================
// FurHire — API layer
// ---------------------------------------------------------
// Single entry point for every page's data access. Page scripts
// call `FurHireAPI.xxx()` — never raw fetch, never localStorage
// directly — so swapping the backend (or stubbing it in tests)
// is a single-line change here.
//
// When `FURHIRE_CONFIG.MOCK_MODE` is true we delegate to the
// localStorage-backed FurHireMockAPI. When it's false (the
// default, once the real server is running), we hit the REST
// endpoints documented in docs/API_CONTRACT.md.
// =========================================================

(function () {
  const cfg = window.FURHIRE_CONFIG;
  const mock = window.FurHireMockAPI;

  // Default request timeout in milliseconds. The backend is
  // local SQLite, so any request taking longer than this is
  // almost certainly hung (network down, server crashed, etc.)
  // — better to fail fast and tell the user than to spin forever.
  const REQUEST_TIMEOUT_MS = 15000;


  // =========================================================
  // Real-backend fetch helper
  // =========================================================

  /**
   * Issue a JSON HTTP request to the backend. Automatically:
   *   - Includes the httpOnly `furhire_session` cookie via
   *     `credentials: "include"`. The token is never JS-reachable
   *     — the browser attaches the cookie on same-origin requests
   *     and this flag makes sure it's also attached on CORS
   *     requests from a separately-hosted dev frontend.
   *   - Aborts with a "Request timed out" error after 15s.
   *   - Serializes `body` as JSON when present.
   *   - Parses the response body as JSON (or returns null for
   *     empty-body responses).
   *   - Throws an Error whose `.message` is the server's
   *     `{ message }` field, so page scripts can just
   *     `.catch(err => toast(err.message, "error"))`.
   */
  async function http(method, path, body) {
    // AbortController gives us a clean way to enforce a timeout
    // while still letting fetch() handle network errors normally.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let res;
    try {
      res = await fetch(cfg.API_BASE_URL + path, {
        method,
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Request timed out. Please try again.");
      }
      // Network error (offline, DNS failure, etc.) — surface a
      // user-friendly message instead of the cryptic "Failed to fetch".
      throw new Error("Could not reach the server. Check your connection and try again.");
    } finally {
      clearTimeout(timeoutId);
    }

    const text = await res.text();

    // Parse response body — wrapped in try/catch because a
    // misconfigured server (or a 502 returning HTML) will yield
    // non-JSON text and we'd rather surface a clear error than
    // a SyntaxError stack trace.
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (_) {
        if (!res.ok) {
          throw new Error(`Server error (HTTP ${res.status}).`);
        }
        throw new Error("Server returned an invalid response.");
      }
    }

    if (!res.ok) {
      const msg = (data && data.message) || ("Request failed: " + res.status);
      throw new Error(msg);
    }
    return data;
  }


  // =========================================================
  // Real REST implementation
  // ---------------------------------------------------------
  // Method names and shapes MUST match mock-api.js. Each line
  // maps 1:1 to a row in docs/API_CONTRACT.md.
  // =========================================================

  /** Encode a search term safely for a query string. */
  function searchSuffix(opts) {
    const q = (opts && opts.q) || "";
    return q ? "?q=" + encodeURIComponent(q) : "";
  }

  const real = {
    // --- auth (Google OAuth handles login/register via server-side flow) ---
    getCurrentUser: ()        => http("GET",  "/auth/me"),
    updateProfile: (data)     => http("PUT",  "/auth/me", data),

    // --- providers (public profile) ---
    getProvider: (id)         => http("GET",  "/providers/" + id),

    // --- services ---
    listServices: (opts)      => http("GET",  "/services" + searchSuffix(opts)),
    getService:   (id)        => http("GET",  "/services/" + id),
    createService:(data)      => http("POST", "/services", data),
    updateService:(id, data)  => http("PUT",  "/services/" + id, data),
    deleteService:(id)        => http("DELETE","/services/" + id),

    // --- pets ---
    listPets:  ()             => http("GET",  "/pets?userId=me"),
    getPet:    (id)           => http("GET",  "/pets/" + id),
    createPet: (data)         => http("POST", "/pets", data),
    updatePet: (id, data)     => http("PUT",  "/pets/" + id, data),
    deletePet: (id)           => http("DELETE","/pets/" + id),

    // --- availability (GET/POST nested under a service, DELETE flat) ---
    listAvailability:  (sid)        => http("GET",  "/services/" + sid + "/availability"),
    createAvailability:(sid, data)  => http("POST", "/services/" + sid + "/availability", data),
    deleteAvailability:(slotId)     => http("DELETE","/availability/" + slotId),

    // --- bookings ---
    createBooking: (data)           => http("POST", "/bookings", data),
    listCustomerBookings: ()        => http("GET",  "/bookings?role=customer"),
    listProviderBookings: ()        => http("GET",  "/bookings?role=provider"),
    acceptBooking:  (id)            => http("PUT",  "/bookings/" + id + "/accept"),
    declineBooking: (id)            => http("PUT",  "/bookings/" + id + "/decline"),
    completeBooking:(id)            => http("PUT",  "/bookings/" + id + "/complete"),
    cancelBooking:  (id)            => http("PUT",  "/bookings/" + id + "/cancel"),

    // --- reviews ---
    listReviews:  (sid)             => http("GET",  "/services/" + sid + "/reviews"),
    createReview: (data)            => http("POST", "/reviews", data),

    // --- admin (all gated server-side by is_admin=1) ---
    adminListServices:  ()          => http("GET",  "/admin/services"),
    adminListUsers:     ()          => http("GET",  "/admin/users"),
    adminRemoveService: (id)        => http("DELETE","/admin/services/" + id),
    adminSuspendUser:   (id)        => http("PUT",  "/admin/users/" + id + "/suspend"),
    adminUnsuspendUser: (id)        => http("PUT",  "/admin/users/" + id + "/unsuspend")
  };

  // Export the chosen implementation under a fixed name. Page
  // scripts write `FurHireAPI.listServices()` and never care
  // whether it's the real or mock one under the hood.
  window.FurHireAPI = cfg.MOCK_MODE ? mock : real;
})();

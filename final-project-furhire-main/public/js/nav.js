// =========================================================
// FurHire — Shared navigation injector
// ---------------------------------------------------------
// Every page has an empty `<header id="site-header"></header>`
// placeholder and loads this script. On DOMContentLoaded we
// render the full top nav from scratch based on the current
// session — so "Dashboard", "My Pets", etc. only appear to
// signed-in users, and "Admin" only to admins.
//
// Also wires:
//   - the log-out button (POST /auth/logout server-side, then
//     clears the cached user in localStorage)
//   - the mobile hamburger toggle
//   - a site-wide footer
//   - mock-mode "Reset demo" shortcut
// =========================================================

(function () {

  // Brief delay between toast/logout request and the redirect so
  // the toast is readable. Matches the form-submit redirect delay
  // used elsewhere in the app for consistency.
  const LOGOUT_REDIRECT_MS = 400;
  // Frame yield before focusing the H1 so page scripts that
  // populate the heading text (e.g. pet-form's edit mode) have
  // committed their text before we move focus.
  const FOCUS_YIELD_MS = 40;

  // Pages where we should NOT auto-focus the <h1> on load. Auth
  // flows keep focus on the primary action (Google button), and
  // oauth-landing immediately redirects.
  const SKIP_FOCUS_PAGES = new Set([
    "login.html",
    "oauth-landing.html"
  ]);


  /** First letter(s) of a name for the avatar circle. */
  function initials(name) {
    if (!name) return "?";
    const parts = String(name).trim().split(/\s+/).slice(0, 2);
    return parts.map(p => p.charAt(0).toUpperCase()).join("") || "?";
  }


  /**
   * Build the header HTML and install its event handlers.
   * Runs once per page load.
   */
  function render() {
    const header = document.getElementById("site-header");
    if (!header) return;

    header.classList.add("site-header");

    const user = getSessionUser();
    // Last path component — e.g. "index.html" / "dashboard.html".
    // Used to apply the `active` class for the current nav entry.
    const page = (location.pathname.split("/").pop() || "index.html").toLowerCase();

    // Single source of truth for the nav items. `show` controls
    // visibility; admin-only items only render when user.isAdmin.
    const links = [
      { href: "index.html",             label: "Browse",      show: true },
      { href: "dashboard.html",         label: "Dashboard",   show: !!user },
      { href: "pets.html",              label: "My Pets",     show: !!user },
      { href: "my-bookings.html",       label: "My Bookings", show: !!user },
      { href: "provider-requests.html", label: "Requests",    show: !!user },
      { href: "admin.html",             label: "Admin",       show: !!(user && user.isAdmin) }
    ];

    const linksHtml = links.filter(l => l.show).map(l => {
      const active = page === l.href.toLowerCase() ? " class=\"active\"" : "";
      return `<li><a href="${l.href}"${active}>${l.label}</a></li>`;
    }).join("");

    // Mock-mode only: quick reset button to reseed the demo.
    const mockBadge = window.FURHIRE_CONFIG && window.FURHIRE_CONFIG.MOCK_MODE
      ? `<a class="btn small ghost" href="#" id="nav-reset" title="Wipe localStorage and reseed demo data">Reset demo</a>`
      : "";

    const rightHtml = user
      ? `${mockBadge}
         <a href="profile.html" class="nav-greeting" title="Edit profile"><span class="avatar" aria-hidden="true">${initials(user.name)}</span><span>Hi, ${esc(user.name)}</span></a>
         <a class="btn small secondary" href="#" id="nav-logout">Log out</a>`
      : `${mockBadge}
         <a class="btn small" href="login.html">Sign in</a>`;

    const hamburgerSvg = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="3" y1="6"  x2="21" y2="6"></line>
        <line x1="3" y1="12" x2="21" y2="12"></line>
        <line x1="3" y1="18" x2="21" y2="18"></line>
      </svg>`;

    header.innerHTML = `
      <div class="wrap">
        <a href="index.html" class="brand">Fur<span>Hire</span></a>
        <button type="button" class="nav-toggle" id="nav-toggle" aria-label="Menu" aria-expanded="false" aria-controls="site-menu">${hamburgerSvg}</button>
        <ul class="nav-links" id="site-menu">${linksHtml}</ul>
        <div class="nav-user">${rightHtml}</div>
      </div>
    `;

    // --- Hamburger toggle (mobile) ---
    const toggle = document.getElementById("nav-toggle");
    if (toggle) {
      toggle.addEventListener("click", function () {
        const open = header.classList.toggle("nav-open");
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }

    // --- Log out handler ---
    // Clears the local session immediately (so the next page render
    // looks logged-out) and fires a best-effort logout call to the
    // server. Network failures are surfaced as a toast — the user
    // is still effectively logged out client-side.
    const logout = document.getElementById("nav-logout");
    if (logout) {
      logout.addEventListener("click", function (e) {
        e.preventDefault();
        clearSession();
        fetch("/auth/logout", { method: "POST", credentials: "include" })
          .catch(() => toast("Couldn't reach the server, but you're logged out locally.", "error"));
        toast("Logged out");
        setTimeout(() => { window.location.href = "index.html"; }, LOGOUT_REDIRECT_MS);
      });
    }

    // --- Mock reset handler (mock mode only) ---
    const reset = document.getElementById("nav-reset");
    if (reset) {
      reset.addEventListener("click", function (e) {
        e.preventDefault();
        FurHireModal.confirm({
          title: "Reset demo data?",
          message: "This wipes all demo data and logs you out. This cannot be undone.",
          confirmLabel: "Reset",
          danger: true
        }).then(ok => {
          if (!ok) return;
          if (window.FurHireMockAPI && window.FurHireMockAPI.__resetDb) {
            window.FurHireMockAPI.__resetDb();
          }
          clearSession();
          toast("Demo data reset", "success");
          setTimeout(() => { window.location.href = "index.html"; }, LOGOUT_REDIRECT_MS);
        });
      });
    }

    // --- Footer (global) ---
    // Only render once per page even on hot-reload / double render.
    if (!document.querySelector(".site-footer")) {
      const year = new Date().getFullYear();
      const footer = document.createElement("footer");
      footer.className = "site-footer";
      footer.innerHTML = `
        <div class="wrap">
          <span class="brand" aria-hidden="true">Fur<span>Hire</span></span>
          <nav aria-label="Footer">
            <a href="index.html">Browse</a>
            <a href="about.html">About</a>
            <a href="contact.html">Contact</a>
            <a href="terms.html">Terms</a>
            <a href="privacy.html">Privacy</a>
          </nav>
          <span class="small muted">&copy; ${year} · Made at Lafayette</span>
        </div>
      `;
      document.body.appendChild(footer);
    }

    // --- Focus the main heading for AT (except on auth pages) ---
    if (!SKIP_FOCUS_PAGES.has(page)) {
      // Defer a tick so page scripts that populate the h1 (e.g. the
      // pet-form edit flow) have a chance to set its text first.
      setTimeout(() => {
        if (typeof focusMainHeading === "function") focusMainHeading();
      }, FOCUS_YIELD_MS);
    }
  }

  // Run once the DOM is parsed. If we're already interactive
  // (e.g. deferred script), render immediately.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", render);
  } else {
    render();
  }
})();

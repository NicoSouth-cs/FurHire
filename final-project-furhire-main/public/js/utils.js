// =========================================================
// FurHire — Shared utility helpers
// ---------------------------------------------------------
// Every page loads this file (via <script src="js/utils.js">)
// before its page-specific script, so it's safe to use any of
// these from pages directly. The file is intentionally flat
// (no module wrapper) because we want `$`, `qs`, `toast`, `esc`
// etc. as globals for page scripts to consume.
//
// Sections:
//   1. DOM helpers          — $, $all
//   2. Query string         — qs
//   3. Session / auth       — getSessionUser, setSession,
//                             clearSession, requireAuth
//   4. Toast                — toast(message, kind)
//   5. Skeleton / spinner   — skeleton(opts), spinner(size),
//                             emptyState(messageHtml, actionHtml)
//   6. Focus management     — focusMainHeading
//   7. Date / time          — formatDate, dayOfWeekFromDate,
//                             timeInRange
//   8. Status badge         — statusBadge
//   9. Form validation      — markInvalid, clearInvalid,
//                             showFormError, showFormSuccess,
//                             lockSubmit
//  10. HTML escape          — esc
//  11. Render helpers       — renderServiceCard, renderReview,
//                             renderRatingSummary
//  12. Star picker          — initStarPickers (auto-init)
//  13. Misc                 — debounce
// =========================================================


// =========================================================
// 1. DOM helpers
// =========================================================

/**
 * Shorthand for document.querySelector, optionally scoped to a
 * root element. Named after the jQuery API because it reads
 * nicely inline: `$("#search")` / `$(".row", container)`.
 */
function $(sel, root) { return (root || document).querySelector(sel); }


/**
 * Same shape as `$` but returns an Array (not NodeList) so you
 * can `.map` / `.filter` without copying first.
 */
function $all(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }


// =========================================================
// 2. Query string
// =========================================================

/**
 * Read a single ?query=param from the current URL. Returns null
 * when absent (same as URLSearchParams.get()).
 */
function qs(name) {
  const params = new URLSearchParams(window.location.search);
  return params.get(name);
}


// =========================================================
// 3. Session / auth
// ---------------------------------------------------------
// The auth JWT lives in an httpOnly cookie (`furhire_session`)
// that JavaScript cannot read or touch — the browser attaches it
// automatically on same-origin API requests. All we keep in
// localStorage is the cached user object for UI personalization:
//
//   - FURHIRE_CONFIG.STORAGE.USER — JSON-serialized user object
//
// That's populated by oauth-landing.js after Google OAuth and
// cleared on logout. The token is never JS-reachable.
// =========================================================


/**
 * Return the currently-logged-in user, or null when signed out.
 * Wrapped in try/catch so a corrupted localStorage entry (e.g.
 * a truncated value or hand-edited JSON) clears itself rather
 * than crashing every page that uses auth.
 */
function getSessionUser() {
  try {
    const raw = localStorage.getItem(window.FURHIRE_CONFIG.STORAGE.USER);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    // Corrupt entry — drop it so the next render treats the user
    // as logged out. They'll be redirected to login on the next
    // requireAuth() call.
    try { localStorage.removeItem(window.FURHIRE_CONFIG.STORAGE.USER); } catch (_) {}
    return null;
  }
}


/**
 * Persist the cached user object. Call after a profile update
 * so the nav greeting refreshes on the next page render. The
 * auth cookie is untouched.
 */
function setSession(user) {
  try {
    localStorage.setItem(window.FURHIRE_CONFIG.STORAGE.USER, JSON.stringify(user));
  } catch (_) {
    // Quota exceeded or private mode — nothing we can do here,
    // the next requireAuth() will redirect to login.
  }
}


/**
 * Clear the cached user. The server-side cookie is cleared by
 * POST /auth/logout — nav.js's logout handler calls that before
 * invoking clearSession().
 */
function clearSession() {
  try { localStorage.removeItem(window.FURHIRE_CONFIG.STORAGE.USER); } catch (_) {}
}


/**
 * Guard a page that requires authentication. If there's no
 * session, remember where the user was trying to go (so we can
 * bounce them back post-login) and redirect to /login.html.
 *
 * Returns the user on success, null when redirecting — callers
 * should bail early on null (`if (!requireAuth()) return`) to
 * stop double-work while the redirect kicks in.
 */
function requireAuth() {
  const u = getSessionUser();
  if (!u) {
    const here = window.location.pathname + window.location.search;
    // Don't remember login/oauth pages — that'd create a loop.
    if (here && here !== "/login.html" && !here.startsWith("/oauth-landing")) {
      try { sessionStorage.setItem("furhire_redirect_after_login", here); } catch (_) {}
    }
    window.location.href = "login.html";
    return null;
  }
  return u;
}


// (Note: oauth-landing.js reads/clears the redirect destination
//  inline rather than via a helper; kept simple because that's
//  the only call site.)


// =========================================================
// 4. Toast
// =========================================================

/**
 * Show a transient status message at the bottom of the screen.
 * Creates the toast element lazily on first call so pages don't
 * need to include a placeholder div.
 *
 * @param {string} message — text content (no HTML; safe by default)
 * @param {"success"|"error"|undefined} kind — tints the background
 */
function toast(message, kind) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    // Screen readers announce the message as it changes.
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.setAttribute("aria-atomic", "true");
    document.body.appendChild(el);
  }
  el.textContent = message;
  // Reset variant classes, then apply the new one so CSS can override
  // the inline background via !important (see styles.css §17).
  el.classList.remove("success", "error");
  if (kind === "success" || kind === "error") el.classList.add(kind);
  // Inline style is kept because utils.test.js asserts it's truthy.
  el.style.background = kind === "error" ? "#c92a2a" :
                        kind === "success" ? "#2b8a3e" : "#1c2433";
  el.classList.add("show");
  // Reset the hide timer on each call so rapid toasts don't flash.
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2400);
}


// =========================================================
// 5. Skeleton / spinner
// =========================================================

/**
 * Return a string of skeleton placeholder HTML. Used to replace
 * "Loading…" text on dynamic lists so the layout doesn't jump
 * when real data arrives.
 *
 * @param {object} opts
 * @param {number} opts.count   — how many placeholder rows (default 3)
 * @param {"card"|"line"|"row"} opts.variant — placeholder shape (default "line")
 */
function skeleton(opts) {
  const o = opts || {};
  // Cap to a sane max so a malformed call can't allocate a huge array.
  const count = Math.min(Math.max(1, o.count || 3), 20);
  const variant = o.variant || "line";
  if (variant === "card") {
    return `<div class="grid" aria-hidden="true">${
      Array.from({ length: count }).map(() => `<div class="skeleton card-sk"></div>`).join("")
    }</div>`;
  }
  if (variant === "row") {
    return `<div aria-hidden="true">${
      Array.from({ length: count }).map(() => `<div class="skeleton row"></div>`).join("")
    }</div>`;
  }
  return `<div aria-hidden="true">${
    Array.from({ length: count }).map(() => `<div class="skeleton"></div>`).join("")
  }</div>`;
}


/**
 * Return a spinner SVG element as a string. Announces "Loading"
 * to assistive tech via role=status + aria-label.
 */
function spinner(size) {
  const cls = size === "lg" ? "spinner lg" : size === "sm" ? "spinner sm" : "spinner";
  return `<span class="${cls}" role="status" aria-label="Loading"></span>`;
}


/**
 * Render a friendly "no data" placeholder. Centers a small mascot
 * SVG above the message — replaces the bare `<p class="empty">`
 * pattern used everywhere previously, which contributed to the
 * "feels like a hospital" feedback (too clinical, no personality).
 *
 * The message can include HTML (e.g. an inline <a>); pass plain
 * text if you want defaults. Action HTML is optional — typically
 * a `<a class="btn">…</a>` the user can click to recover.
 *
 * @param {string} messageHtml — HTML or text for the body line
 * @param {string} actionHtml  — optional CTA HTML (e.g. a button)
 * @returns {string} HTML
 */
function emptyState(messageHtml, actionHtml) {
  // Inline cat-and-hearts mascot. Stays in the warm palette via
  // currentColor / hardcoded warm hues.
  const mascot = `
    <svg class="mascot" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="60" cy="104" rx="40" ry="6" fill="#cfb997" opacity="0.45"/>
      <!-- body -->
      <path d="M30 70 Q30 50 60 50 Q90 50 90 70 L90 92 Q90 100 82 100 L38 100 Q30 100 30 92 Z" fill="#c4654b"/>
      <!-- belly -->
      <ellipse cx="60" cy="84" rx="20" ry="12" fill="#fdefd4" opacity="0.7"/>
      <!-- head -->
      <circle cx="60" cy="48" r="26" fill="#c4654b"/>
      <!-- ears -->
      <path d="M40 32 L36 18 L52 28 Z" fill="#8a3f2c"/>
      <path d="M80 32 L84 18 L68 28 Z" fill="#8a3f2c"/>
      <!-- inner ears -->
      <path d="M42 30 L42 22 L48 28 Z" fill="#e89a3c" opacity="0.7"/>
      <path d="M78 30 L78 22 L72 28 Z" fill="#e89a3c" opacity="0.7"/>
      <!-- eyes (closed, content) -->
      <path d="M50 46 Q54 50 58 46" stroke="#2d241d" stroke-width="2" fill="none" stroke-linecap="round"/>
      <path d="M62 46 Q66 50 70 46" stroke="#2d241d" stroke-width="2" fill="none" stroke-linecap="round"/>
      <!-- nose -->
      <path d="M58 54 L62 54 L60 57 Z" fill="#2d241d"/>
      <!-- whiskers -->
      <line x1="46" y1="56" x2="36" y2="54" stroke="#2d241d" stroke-width="1" stroke-linecap="round"/>
      <line x1="46" y1="58" x2="36" y2="60" stroke="#2d241d" stroke-width="1" stroke-linecap="round"/>
      <line x1="74" y1="56" x2="84" y2="54" stroke="#2d241d" stroke-width="1" stroke-linecap="round"/>
      <line x1="74" y1="58" x2="84" y2="60" stroke="#2d241d" stroke-width="1" stroke-linecap="round"/>
      <!-- floating hearts -->
      <path d="M22 36 Q22 32 26 32 Q28 32 28 35 Q28 32 30 32 Q34 32 34 36 Q34 41 28 46 Q22 41 22 36 Z" fill="#67847a" opacity="0.55"/>
      <path d="M90 26 Q90 23 93 23 Q94 23 94 25 Q94 23 96 23 Q99 23 99 26 Q99 30 94 33 Q90 30 90 26 Z" fill="#e89a3c" opacity="0.7"/>
    </svg>`;
  const action = actionHtml ? `<div class="empty-action">${actionHtml}</div>` : "";
  return `
    <div class="empty-state">
      ${mascot}
      <p class="empty-message">${messageHtml}</p>
      ${action}
    </div>`;
}


// =========================================================
// 6. Focus management
// =========================================================

/**
 * After a page has rendered its main content, move focus to the
 * h1 so keyboard + AT users know the page changed. Safe no-op if
 * no h1 is present. Pages call this explicitly after their first
 * render; login/register/oauth-landing skip it (focus belongs on
 * the primary action there).
 */
function focusMainHeading() {
  const h = document.querySelector("main h1") || document.querySelector("h1");
  if (!h) return;
  if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
  try { h.focus({ preventScroll: true }); } catch (_) { h.focus(); }
}


// =========================================================
// 7. Dates / time
// =========================================================

/**
 * Render an ISO-ish date string as a human-readable "Apr 21, 2026".
 * Returns the original input unchanged if it can't be parsed so
 * the UI is never blank.
 */
function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}


/**
 * "YYYY-MM-DD" → "Sun"…"Sat" (3-letter abbreviation matching
 * the `day_of_week` column format). Forcing T00:00:00 is
 * important: "2026-05-02" alone is parsed as UTC midnight
 * and can shift across the date line in negative offsets.
 */
function dayOfWeekFromDate(isoDate) {
  const d = new Date(isoDate + "T00:00:00");
  return ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getDay()];
}


/**
 * Inclusive-start, exclusive-end "HH:MM" range check. Safe for
 * string comparison because the inputs are zero-padded.
 */
function timeInRange(time, start, end) {
  return time >= start && time < end;
}


// =========================================================
// 8. Status badge HTML
// =========================================================

/**
 * Render a booking status as a coloured pill. The CSS class
 * matches the lowercased status name (see styles.css .badge.*).
 */
function statusBadge(status) {
  const safe = (status || "").toLowerCase();
  return `<span class="badge ${safe}">${safe}</span>`;
}


// =========================================================
// 9. Form validation helpers
// ---------------------------------------------------------
// Pages render .field containers with an inner .error <div>. The
// helpers toggle an `invalid` class on the container so the CSS
// highlights the input and displays the message.
// =========================================================

/** Mark a single .field as invalid with a message. */
function markInvalid(fieldEl, message) {
  if (!fieldEl) return;
  fieldEl.classList.add("invalid");
  const err = fieldEl.querySelector(".error");
  if (err) err.textContent = message;
}


/** Remove every invalid state in a form + clear the top-level error/success banners. */
function clearInvalid(form) {
  if (!form) return;
  $all(".field.invalid", form).forEach(f => f.classList.remove("invalid"));
  const fe = form.querySelector(".form-error");
  if (fe) { fe.classList.remove("show"); fe.textContent = ""; }
  const fs = form.querySelector(".form-success");
  if (fs) { fs.classList.remove("show"); fs.textContent = ""; }
}


/** Show the top-of-form error banner. */
function showFormError(form, message) {
  if (!form) return;
  const fe = form.querySelector(".form-error");
  if (fe) {
    fe.textContent = message;
    fe.classList.add("show");
  }
}


/** Show the top-of-form success banner. */
function showFormSuccess(form, message) {
  if (!form) return;
  const fs = form.querySelector(".form-success");
  if (fs) {
    fs.textContent = message;
    fs.classList.add("show");
  }
}


/**
 * Disable the form's submit button and optionally swap its
 * label to a "busy" string. Returns a function that restores
 * the original label + enabled state — call it in .then/.catch
 * after the async work completes.
 *
 *   const unlock = lockSubmit(form, "Saving…");
 *   api.save().then(unlock, err => { unlock(); showError(err); });
 */
function lockSubmit(form, busyLabel) {
  const btn = form && form.querySelector("button[type=submit]");
  if (!btn) return function () {};
  const originalLabel = btn.textContent;
  btn.disabled = true;
  // Stash original label in a data-attr so re-entrant calls still restore correctly.
  btn.dataset.originalLabel = originalLabel;
  if (busyLabel) btn.textContent = busyLabel;
  return function unlock() {
    btn.disabled = false;
    btn.textContent = btn.dataset.originalLabel || originalLabel;
  };
}


// =========================================================
// 10. HTML escape (safe rendering)
// =========================================================

/**
 * Escape the 5 HTML-sensitive characters. All user-supplied
 * strings should go through this before being interpolated
 * into innerHTML — the app is littered with template literals
 * and a single unescaped pet name could break the layout (or
 * worse, inject script on a logged-in admin's view).
 */
function esc(s) {
  if (s === null || s === undefined) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


// =========================================================
// 11. Shared render helpers
// ---------------------------------------------------------
// Used by both home.html and provider.html so the marketplace
// grid looks identical in every context. `s` is an enriched
// service row (see Service.enrich in the backend). The whole
// card is a single <a> — avoid nesting interactive elements
// inside it or browsers will refuse to navigate on click.
// =========================================================

/**
 * Map of normalized species (lowercased) → CSS class for the
 * service-card border accent. Falls back to "species-other".
 * Keep entries lowercased; the lookup lowercases the input.
 */
const SPECIES_CSS_CLASS = {
  dog: "species-dog",
  cat: "species-cat",
  bird: "species-bird",
  parrot: "species-bird",
  rabbit: "species-rabbit",
  bunny: "species-rabbit",
  horse: "species-horse"
};


/** Render a single marketplace service card. */
function renderServiceCard(s) {
  const petLabel = s.pet ? `${esc(s.pet.name)} • ${esc(s.pet.species)}` : "";
  const speciesKey = String((s.pet && s.pet.species) || "").trim().toLowerCase();
  const speciesClass = SPECIES_CSS_CLASS[speciesKey] || "species-other";

  // Vacation indicator on the card so customers see it at a glance.
  const onVacation = s.pet && s.pet.vacationMode && s.pet.vacationUntil;
  const vacationFlag = onVacation
    ? `<span class="vacation-pill" title="On vacation until ${esc(s.pet.vacationUntil)}">On vacation</span>`
    : "";

  const rating = s.avgRating != null
    ? `<span class="rating" title="${s.reviewCount} review${s.reviewCount === 1 ? "" : "s"}">★ ${s.avgRating.toFixed(1)} <span class="muted small">(${s.reviewCount})</span></span>`
    : `<span class="rating muted small">No reviews yet</span>`;

  return `
    <a class="service-card ${speciesClass}" href="service-detail.html?id=${s.id}">
      <span class="category">${esc(s.category)}</span>
      <h3>${esc(s.title)}</h3>
      ${petLabel ? `<p class="pet">${esc(petLabel)}${vacationFlag}</p>` : vacationFlag}
      <p class="desc">${esc(s.description)}</p>
      <div class="meta">
        <span>$${esc(s.price)}</span>
        <span class="muted small">${esc(s.duration)} min</span>
        ${rating}
      </div>
    </a>
  `;
}


/**
 * Render the standard "★ 4.5 (12 reviews)" or "No reviews yet"
 * summary used in headers across service-detail, service-reviews,
 * and provider pages.
 *
 * @param {number|null} rating  — average rating, or null when no reviews
 * @param {number} count        — total review count
 * @returns {string} HTML
 */
function renderRatingSummary(rating, count) {
  if (rating == null) {
    return `<span class="muted small">No reviews yet</span>`;
  }
  const plural = count === 1 ? "" : "s";
  return `<span class="rating">★ ${rating.toFixed(1)}</span> <span class="muted small">(${count} review${plural})</span>`;
}


/**
 * Render a single review. Used inline on service-detail.html
 * (first 3 reviews) and on service-reviews.html (full list).
 *
 * Field name `authorName` is canonical. `reviewerName` is a
 * fallback for older API shapes — keep until the backend is
 * confirmed to emit `authorName` everywhere.
 */
function renderReview(r) {
  const author = r.authorName || r.reviewerName || "";
  return `
    <div class="review">
      <div class="stars" aria-label="${r.rating} out of 5 stars">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</div>
      <div class="comment">${esc(r.comment)}</div>
      <div class="meta">${author ? esc(author) + " • " : ""}${formatDate(r.createdAt)}</div>
    </div>`;
}


// =========================================================
// 12. Star picker (review rating)
// ---------------------------------------------------------
// Wires up any `[data-star-picker]` element on the page. The
// element must contain exactly 5 `<button type="button">` stars
// and a sibling `<input type="hidden" name="...">` with matching
// `data-star-target`. Clicking a star sets the value (1-5) and
// paints the bar. Keyboard-accessible: arrow keys move the rating.
//
// Auto-runs on DOMContentLoaded so pages don't need to invoke it.
// =========================================================

function initStarPickers(root) {
  const scope = root || document;
  $all("[data-star-picker]", scope).forEach(picker => {
    const targetName = picker.getAttribute("data-star-target");
    // Scope the input lookup to the form containing this picker
    // (or document as a last resort). This prevents collisions when
    // multiple pickers with the same target name appear on one page.
    const formScope = picker.closest("form") || document;
    const input = formScope.querySelector(`input[name="${targetName}"]`);
    const buttons = $all("button", picker);
    if (!input || buttons.length !== 5) return;

    function paint(value, preview) {
      buttons.forEach((b, i) => {
        b.classList.toggle("is-on", !preview && i < value);
        b.classList.toggle("is-hover-on", preview && i < value);
        b.setAttribute("aria-checked", (i + 1 === value && !preview) ? "true" : "false");
      });
    }
    function set(value) {
      input.value = value;
      paint(value, false);
      // Input event lets external validators observe the change.
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    buttons.forEach((btn, i) => {
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      btn.setAttribute("tabindex", i === 0 ? "0" : "-1");
      btn.addEventListener("click", () => {
        set(i + 1);
        btn.focus();
      });
      btn.addEventListener("mouseenter", () => paint(i + 1, true));
      btn.addEventListener("focus", () => paint(i + 1, true));
      btn.addEventListener("keydown", e => {
        const current = Number(input.value) || 0;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          set(Math.min(5, current + 1));
          buttons[Math.min(4, current)].focus();
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          set(Math.max(1, current - 1));
          buttons[Math.max(0, current - 2)].focus();
        }
      });
    });
    picker.addEventListener("mouseleave", () => paint(Number(input.value) || 0, false));
    picker.addEventListener("focusout", () => paint(Number(input.value) || 0, false));
    picker.setAttribute("role", "radiogroup");

    // Repaint if the input is set externally (e.g. prefill).
    paint(Number(input.value) || 0, false);
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initStarPickers());
  } else {
    initStarPickers();
  }
}


// =========================================================
// 13. Misc utilities
// =========================================================

/**
 * Classic trailing-edge debounce. Returns a wrapped function
 * that postpones invocation until `wait` ms have elapsed since
 * its last call. Useful for search inputs so we don't re-render
 * the marketplace grid on every keystroke.
 */
function debounce(fn, wait) {
  let t = null;
  return function debounced() {
    const args = arguments;
    const ctx = this;
    clearTimeout(t);
    t = setTimeout(() => fn.apply(ctx, args), wait);
  };
}

// =========================================================
// FurHire — Shared modal component
// ---------------------------------------------------------
// Promise-returning replacement for window.confirm(). The
// dialog root is injected lazily on first call so pages don't
// need any static markup. Mirrors the ergonomics of toast()
// in utils.js — a single global the rest of the app calls.
//
//   FurHireModal.confirm({
//     title: "Delete pet?",
//     message: "This can't be undone.",
//     confirmLabel: "Delete",
//     danger: true
//   }).then(confirmed => { ... });
//
// Accessibility:
//   - role="dialog" + aria-modal="true"
//   - Focus moves to confirm button on open
//   - Tab and Shift+Tab cycle between cancel and confirm
//   - Esc cancels
//   - Focus returns to the element that triggered the modal
// =========================================================

(function () {
  let rootEl = null;
  let lastTrigger = null;
  let activeResolve = null;
  let keydownHandler = null;
  // Cache the resolved CSS `display` of the message element so we
  // can restore it accurately when toggling between hidden ("none")
  // and visible. Setting `style.display = ""` only works if the
  // default in CSS is `block` — we read the actual default once.
  let messageDefaultDisplay = "";


  /**
   * Create the modal DOM on first use. Idempotent — subsequent
   * calls reuse the cached root. Uses role="dialog" +
   * aria-modal="true" so assistive tech announces it properly.
   */
  function ensureRoot() {
    if (rootEl) return rootEl;
    rootEl = document.createElement("div");
    rootEl.id = "furhire-modal-root";
    rootEl.className = "modal-backdrop hidden";
    rootEl.setAttribute("aria-hidden", "true");
    rootEl.innerHTML = `
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="furhire-modal-title">
        <h2 id="furhire-modal-title" class="modal-title"></h2>
        <p class="modal-message"></p>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-modal-cancel></button>
          <button type="button" class="btn" data-modal-confirm></button>
        </div>
      </div>
    `;
    document.body.appendChild(rootEl);

    // Capture the resolved default display of the message element
    // (typically "block") so we can restore it after hiding.
    const msgEl = rootEl.querySelector(".modal-message");
    messageDefaultDisplay = window.getComputedStyle(msgEl).display || "block";

    // Backdrop click (but not dialog click) dismisses. Bound once
    // here — the cancel/confirm button listeners below are also
    // bound once and reused across every subsequent confirm() call.
    rootEl.addEventListener("click", function (e) {
      if (e.target === rootEl) resolveWith(false);
    });
    rootEl.querySelector("[data-modal-cancel]").addEventListener("click", () => resolveWith(false));
    rootEl.querySelector("[data-modal-confirm]").addEventListener("click", () => resolveWith(true));
    return rootEl;
  }


  /** Resolve the active confirm() promise and tear down. */
  function resolveWith(value) {
    if (!activeResolve) return;
    const r = activeResolve;
    activeResolve = null;
    close();
    r(value);
  }


  /** Hide the modal and detach the document-level keydown listener. */
  function close() {
    if (!rootEl) return;
    rootEl.classList.add("hidden");
    rootEl.setAttribute("aria-hidden", "true");
    if (keydownHandler) {
      document.removeEventListener("keydown", keydownHandler);
      keydownHandler = null;
    }
    // Return focus to the element that triggered the modal so
    // keyboard users aren't stranded at document start.
    if (lastTrigger && typeof lastTrigger.focus === "function") {
      try { lastTrigger.focus(); } catch (_) {}
    }
    lastTrigger = null;
  }


  /**
   * Open a confirm dialog. Returns a Promise<boolean>: true when
   * the user clicks Confirm, false on Cancel / backdrop / ESC.
   * Only one modal can be open at a time — a second call while
   * one is open auto-cancels the first.
   *
   * @param {object} opts
   * @param {string} opts.title         — heading text (default "Are you sure?")
   * @param {string} opts.message       — body text (optional)
   * @param {string} opts.confirmLabel  — confirm button text (default "Confirm")
   * @param {string} opts.cancelLabel   — cancel button text (default "Cancel")
   * @param {boolean} opts.danger       — paint the confirm button red (default false)
   * @returns {Promise<boolean>}
   */
  function confirm(opts) {
    const options = Object.assign({
      title: "Are you sure?",
      message: "",
      confirmLabel: "Confirm",
      cancelLabel: "Cancel",
      danger: false
    }, opts || {});

    // If a modal is already open, reject its promise as "cancelled"
    // so the caller doesn't hang. Then open the new one.
    if (activeResolve) resolveWith(false);

    const el = ensureRoot();
    lastTrigger = document.activeElement;

    el.querySelector(".modal-title").textContent = options.title;
    const msgEl = el.querySelector(".modal-message");
    msgEl.textContent = options.message;
    msgEl.style.display = options.message ? messageDefaultDisplay : "none";

    const cancelBtn  = el.querySelector("[data-modal-cancel]");
    const confirmBtn = el.querySelector("[data-modal-confirm]");
    cancelBtn.textContent = options.cancelLabel;
    confirmBtn.textContent = options.confirmLabel;
    confirmBtn.classList.toggle("danger", !!options.danger);

    el.classList.remove("hidden");
    el.setAttribute("aria-hidden", "false");

    // Focus the confirm button so Enter submits and Tab stays
    // inside the two action buttons. requestAnimationFrame yields
    // one paint so the focus call lands after the dialog renders.
    requestAnimationFrame(() => {
      try { confirmBtn.focus(); } catch (_) {}
    });

    // Focus trap: Tab and Shift+Tab cycle between confirm and
    // cancel. Esc cancels.
    keydownHandler = function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        resolveWith(false);
      } else if (e.key === "Tab") {
        e.preventDefault();
        // Both directions wrap between the two buttons so focus
        // never escapes the dialog.
        const next = document.activeElement === confirmBtn ? cancelBtn : confirmBtn;
        next.focus();
      }
    };
    document.addEventListener("keydown", keydownHandler);

    return new Promise(resolve => {
      activeResolve = resolve;
    });
  }

  window.FurHireModal = { confirm };
})();

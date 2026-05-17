// =========================================================
// FurHire — My Bookings (customer view)
// ---------------------------------------------------------
// Shows every booking the user has placed, with per-row
// actions that depend on status:
//   pending    → Cancel
//   completed  → Leave review (if not already reviewed)
//   anything   → — (no action)
// =========================================================

/**
 * Page entry point. Aborts via auth redirect if not signed
 * in; otherwise kicks off the initial booking-list render.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;
  load();
});


/**
 * Fetch + render the current user's bookings table. Called
 * on mount and re-called after each successful cancel so the
 * cancelled row's status badge updates without a page reload.
 */
function load() {
  const root = document.getElementById("bookings-root");
  root.innerHTML = '<p class="empty">Loading…</p>';

  FurHireAPI.listCustomerBookings().then(list => {
    if (!list.length) {
      root.innerHTML = emptyState(
        "<strong>No bookings yet</strong>Browse the marketplace and request a service to see it here.",
        '<a class="btn" href="index.html">Browse services</a>'
      );
      return;
    }
    root.innerHTML = `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Service</th><th>Pet</th><th>Date</th><th>Time</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>${list.map(renderRow).join("")}</tbody>
        </table>
      </div>
    `;

    // Wire cancel buttons. Bound after innerHTML swap so new nodes are live.
    $all("[data-cancel]", root).forEach(btn => {
      btn.addEventListener("click", function () {
        const id = this.getAttribute("data-cancel");
        FurHireModal.confirm({
          title: "Cancel booking?",
          message: "This withdraws your request. The provider will be notified.",
          confirmLabel: "Cancel booking",
          cancelLabel: "Keep it",
          danger: true
        }).then(ok => {
          if (!ok) return;
          FurHireAPI.cancelBooking(id)
            .then(() => { toast("Booking cancelled", "success"); load(); })
            .catch(err => toast(err.message, "error"));
        });
      });
    });
  }).catch(err => { root.innerHTML = `<p class="empty">${esc(err.message)}</p>`; });
}

/**
 * Render one `<tr>` for a booking. Action cell varies by
 * status: pending shows Cancel, completed shows Leave Review,
 * everything else shows "—".
 *
 * @param {object} b — enriched booking row from the API
 * @returns {string} HTML
 */
function renderRow(b) {
  const actions = [];
  if (b.status === "pending") {
    actions.push(`<button type="button" class="btn small danger" data-cancel="${b.id}">Cancel</button>`);
  }
  if (b.status === "completed") {
    // We don't pre-check for an existing review here — the server
    // returns 409 if the user tries to review twice, which the
    // review page surfaces cleanly.
    actions.push(`<a class="btn small" href="review.html?bookingId=${b.id}">Leave review</a>`);
  }
  const svcTitle = b.service ? esc(b.service.title) : "—";
  const petName  = b.pet ? esc(b.pet.name) : "—";
  return `
    <tr>
      <td>${svcTitle}</td>
      <td>${petName}</td>
      <td>${esc(b.date)}</td>
      <td>${esc(b.startTime)}</td>
      <td>${statusBadge(b.status)}</td>
      <td>${actions.join(" ") || "—"}</td>
    </tr>
  `;
}

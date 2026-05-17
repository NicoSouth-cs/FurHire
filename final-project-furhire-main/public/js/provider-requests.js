// =========================================================
// FurHire — Provider incoming booking requests
// ---------------------------------------------------------
// Implements UC3: Handle Booking Request.
//
// Lists every booking that targets one of the user's services
// (across all their pets), sorted so pending items that need
// attention bubble to the top. Per-row actions drive the
// booking state machine (accept / decline / complete).
// =========================================================

/**
 * Page entry point. Aborts via auth redirect if not signed in;
 * otherwise kicks off the initial booking-requests render.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;
  load();
});


/** Sort priority for booking statuses (lowest = top of list). */
const STATUS_ORDER = { pending: 0, accepted: 1, completed: 2, declined: 3, cancelled: 4 };


/** Fetch + render all incoming booking requests. */
function load() {
  const root = document.getElementById("requests-root");
  root.innerHTML = skeleton({ count: 4, variant: "row" });

  FurHireAPI.listProviderBookings().then(list => {
    if (!list.length) {
      root.innerHTML = emptyState(
        "<strong>No requests yet</strong>Create services and set availability so customers can book them.",
        '<a class="btn" href="pets.html">Manage services</a>'
      );
      return;
    }

    // Priority sort: pending first (need action), then accepted
    // (upcoming work), then finished/rejected states. Unknown
    // statuses sort last via the (|| 9) fallback.
    list.sort((a, b) => (STATUS_ORDER[a.status] || 9) - (STATUS_ORDER[b.status] || 9));

    root.innerHTML = `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Service</th><th>Customer</th><th>Date</th><th>Time</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>${list.map(renderRow).join("")}</tbody>
        </table>
      </div>
    `;
    bindActions(root);
  }).catch(err => { root.innerHTML = `<p class="empty">${esc(err.message)}</p>`; });
}


/** Row renderer. Actions depend on status (see booking state machine). */
function renderRow(b) {
  const actions = [];
  if (b.status === "pending") {
    // Pending → accept or decline.
    actions.push(`<button type="button" class="btn small success" data-accept="${b.id}">Accept</button>`);
    actions.push(`<button type="button" class="btn small danger"  data-decline="${b.id}">Decline</button>`);
  } else if (b.status === "accepted") {
    // Accepted → mark completed once the service has happened.
    actions.push(`<button type="button" class="btn small" data-complete="${b.id}">Mark completed</button>`);
  }
  return `
    <tr>
      <td>${esc(b.service ? b.service.title : "—")}</td>
      <td>${esc(b.customer ? b.customer.name : "—")}</td>
      <td>${esc(b.date)}</td>
      <td>${esc(b.startTime)}</td>
      <td>${statusBadge(b.status)}</td>
      <td>${actions.join(" ") || "—"}</td>
    </tr>
  `;
}


/**
 * Wire the accept/decline/complete buttons after each render. All
 * three actions confirm first — this view is high-trust but easy
 * to fat-finger, so the modal keeps users from acting by accident.
 */
function bindActions(root) {
  bindBookingAction(root, "data-accept", FurHireAPI.acceptBooking, {
    title: "Accept this booking?",
    message: "The customer will be notified and the request moves to accepted.",
    confirmLabel: "Accept booking"
  }, "Booking accepted");

  bindBookingAction(root, "data-decline", FurHireAPI.declineBooking, {
    title: "Decline this booking?",
    message: "The customer will be notified. This can't be undone.",
    confirmLabel: "Decline booking",
    cancelLabel: "Keep pending",
    danger: true
  }, "Booking declined");

  bindBookingAction(root, "data-complete", FurHireAPI.completeBooking, {
    title: "Mark this booking completed?",
    message: "The customer will be able to leave a review once this is marked completed.",
    confirmLabel: "Mark completed"
  }, "Marked completed");
}


/**
 * Bind every `[attr]` button under `root` to a confirm → API → toast → reload flow.
 *
 * @param {HTMLElement} root
 * @param {string} attr            — data attribute holding the booking id
 * @param {(id) => Promise} apiCall — API method to invoke on confirm
 * @param {object} modalOpts        — forwarded to FurHireModal.confirm
 * @param {string} successMsg
 */
function bindBookingAction(root, attr, apiCall, modalOpts, successMsg) {
  $all(`[${attr}]`, root).forEach(btn => {
    btn.addEventListener("click", function () {
      const id = this.getAttribute(attr);
      FurHireModal.confirm(modalOpts).then(ok => {
        if (!ok) return;
        apiCall(id)
          .then(() => { toast(successMsg, "success"); load(); })
          .catch(err => toast(err.message, "error"));
      });
    });
  });
}

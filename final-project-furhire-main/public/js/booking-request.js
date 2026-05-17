// =========================================================
// FurHire — Booking request page (customer-side)
// ---------------------------------------------------------
// Implements UC2: Request Service Booking.
//
// The flow:
//   1. Load the service (for summary) and its availability
//      slots (for both rendering a "preview" list and for
//      client-side validation of the chosen time).
//   2. When the user submits, we run the same availability
//      check locally for a snappy error message, then POST to
//      /api/bookings. The server runs its own authoritative
//      check on top.
// =========================================================


/**
 * Page entry point. Wires the booking-request form, validates
 * the service id from the URL, fetches summary + availability
 * data in parallel, and sets up the submit handler.
 *
 * Aborts early (auth redirect) if the user isn't signed in.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;

  const form     = document.getElementById("booking-form");
  const summary  = document.getElementById("service-summary");
  const preview  = document.getElementById("availability-preview");
  const backLink = document.getElementById("back-link");

  // `serviceId` is a query-string param — missing it means the
  // user navigated here weirdly. Disable the form and explain.
  const serviceId = qs("serviceId");
  if (!serviceId) {
    showFormError(form, "Missing service id.");
    form.querySelector("button[type=submit]").disabled = true;
    return;
  }
  if (backLink) backLink.href = `service-detail.html?id=${serviceId}`;

  // Two parallel fetches so the page is ready as fast as possible.
  Promise.all([
    FurHireAPI.getService(serviceId),
    FurHireAPI.listAvailability(serviceId)
  ]).then(([svc, slots]) => {
    renderSummary(summary, svc);
    renderAvailabilityPreview(preview, slots);
    bindSubmit(form, svc, slots);
  }).catch(err => showFormError(form, err.message));
});


/**
 * Fill the service summary line at the top of the form so the
 * customer can confirm what they're booking.
 *
 * @param {HTMLElement} target — element receiving textContent
 * @param {object} svc        — enriched service from the API
 */
function renderSummary(target, svc) {
  target.textContent =
    `${svc.title} — $${svc.price} • ${svc.duration} min • ${svc.category}`;
}


/**
 * Render the provider's weekly availability windows as a
 * read-only list above the form. Helps customers pick a time
 * that will actually pass validation.
 *
 * @param {HTMLElement} target — element receiving innerHTML
 * @param {Array<object>} slots — availability rows from the API
 */
function renderAvailabilityPreview(target, slots) {
  target.innerHTML = slots.length
    ? `<ul class="slot-list">${slots.map(s =>
        `<li><span class="day">${esc(s.dayOfWeek)}</span><span>${esc(s.startTime)} – ${esc(s.endTime)}</span></li>`).join("")}</ul>`
    : '<p class="empty">This service has no availability set.</p>';
}


/**
 * Attach the submit handler. Validates the form locally for a
 * snappy "time not available" message, then POSTs to the API.
 * The server re-validates everything authoritatively.
 *
 * @param {HTMLFormElement} form
 * @param {object} svc — service we're booking
 * @param {Array<object>} slots — its availability windows
 */
function bindSubmit(form, svc, slots) {
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearInvalid(form);
    const date = form.date.value;
    const startTime = form.startTime.value;

    // --- Required-field validation ---
    let bad = false;
    if (!date)      { markInvalid(form.date.closest(".field"),      "Date is required"); bad = true; }
    if (!startTime) { markInvalid(form.startTime.closest(".field"), "Start time is required"); bad = true; }
    if (bad) return;

    // --- Client-side availability check ---
    // Purely a UX nicety so the user sees the UC2 "time not
    // available" error without a round-trip. The server re-
    // validates authoritatively in case slots changed between
    // the page load and the submit.
    const day = dayOfWeekFromDate(date);
    const fits = slots.some(s => s.dayOfWeek === day && timeInRange(startTime, s.startTime, s.endTime));
    if (!fits) {
      showFormError(form, "Selected time is not within this service's availability. Please choose another time.");
      return;
    }

    const unlock = lockSubmit(form, "Submitting…");
    FurHireAPI.createBooking({ serviceId: svc.id, date, startTime })
      .then(() => {
        toast("Booking request submitted", "success");
        // Brief delay so the toast is visible before navigating.
        setTimeout(() => { window.location.href = "my-bookings.html"; }, 400);
      })
      .catch(err => {
        // Conflicts (409), removed services (404), suspensions (403)
        // all surface here as human-readable error messages.
        showFormError(form, err.message);
        unlock();
      });
  });
}

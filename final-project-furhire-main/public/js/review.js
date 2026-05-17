// =========================================================
// FurHire — Leave a review
// ---------------------------------------------------------
// Posted by the customer on a completed booking. Pre-checks:
//   - Booking must belong to the current user (customer-side)
//   - Booking status must be 'completed'
// Both are also enforced server-side; we duplicate them here
// so the user gets immediate feedback without a round trip.
// =========================================================


/**
 * Page entry point. Validates that the booking exists, is owned
 * by the caller, and is completed; populates a one-line summary;
 * then wires the submit handler.
 *
 * Aborts early (auth redirect) if the user isn't signed in.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;

  const bookingId = qs("bookingId");
  const form = document.getElementById("review-form");
  if (!bookingId) {
    showFormError(form, "Missing booking id.");
    return;
  }

  validateBookingEligibility(form, bookingId);
  bindSubmit(form, bookingId);
});


/**
 * Verify the booking belongs to the caller and is completed,
 * then populate the summary line so the reviewer knows exactly
 * which booking they're rating. Disables the submit button if
 * the booking is ineligible.
 *
 * Uses listCustomerBookings rather than a dedicated "get
 * booking" endpoint because the API contract doesn't expose
 * the latter — and the list is small so the round-trip is cheap.
 *
 * @param {HTMLFormElement} form
 * @param {string} bookingId — id from the URL
 */
function validateBookingEligibility(form, bookingId) {
  FurHireAPI.listCustomerBookings().then(list => {
    const b = list.find(x => String(x.id) === String(bookingId));
    if (!b) {
      showFormError(form, "Booking not found or not yours.");
      form.querySelector("button[type=submit]").disabled = true;
      return;
    }
    if (b.status !== "completed") {
      showFormError(form, "You can only review bookings that are marked completed.");
      form.querySelector("button[type=submit]").disabled = true;
      return;
    }
    document.getElementById("booking-summary").textContent =
      `${b.service ? b.service.title : "Service"} on ${b.date} at ${b.startTime}`;
  }).catch(err => showFormError(form, err.message));
}


/**
 * Wire the form submit handler. Validates the rating + comment,
 * then POSTs to the API. The 1-5 rating comes from the hidden
 * input populated by utils.js#initStarPickers.
 *
 * @param {HTMLFormElement} form
 * @param {string} bookingId
 */
function bindSubmit(form, bookingId) {
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearInvalid(form);
    const rating  = Number(form.rating.value);
    const comment = form.comment.value.trim();

    let bad = false;
    if (!rating || rating < 1 || rating > 5) {
      markInvalid(form.rating.closest(".field"), "Pick 1-5");
      bad = true;
    }
    // Server accepts empty comments; we require them here to
    // nudge reviewers toward useful feedback.
    if (!comment) {
      markInvalid(form.comment.closest(".field"), "Comment is required");
      bad = true;
    }
    if (bad) return;

    const unlock = lockSubmit(form, "Submitting…");
    FurHireAPI.createReview({ bookingId, rating, comment })
      .then(() => {
        toast("Review submitted", "success");
        // Brief delay so the toast is visible before navigating.
        // Standardized at 400ms across every form-submit redirect.
        setTimeout(() => { window.location.href = "my-bookings.html"; }, 400);
      })
      .catch(err => {
        // 409 (already reviewed) / 403 (not yours) / 400 (bad rating)
        // all surface via err.message.
        showFormError(form, err.message);
        unlock();
      });
  });
}

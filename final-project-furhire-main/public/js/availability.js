// =========================================================
// FurHire — Availability management for a service
// ---------------------------------------------------------
// Provider-side CRUD for weekly recurring time slots. The
// page is gated to authenticated users, but server-side
// ownership checks are the real source of truth.
// =========================================================

/**
 * Page entry point. Validates the `?serviceId` query param,
 * fetches the service title for the page header, kicks off
 * the initial slot list render, and wires the add-slot form.
 *
 * Aborts via auth redirect if not signed in.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;

  const form         = document.getElementById("slot-form");
  const serviceNote  = document.getElementById("availability-service");
  const backLink     = document.getElementById("back-to-service");

  // `?serviceId=…` is required to know which service we're editing.
  const serviceId = qs("serviceId");
  if (!serviceId) {
    showFormError(form, "Missing service id.");
    form.querySelector("button[type=submit]").disabled = true;
    return;
  }
  if (backLink) backLink.href = `service-detail.html?id=${serviceId}`;

  // Fetch the service title for a friendly page description. If
  // it fails we still render the form (the slots query below is
  // the authoritative one for this page) but surface the error.
  FurHireAPI.getService(serviceId)
    .then(svc => {
      serviceNote.textContent = `Managing availability for "${svc.title}". Pick the weekly time slots when this service can be booked.`;
    })
    .catch(err => {
      serviceNote.textContent = "Service details unavailable.";
      toast(err.message, "error");
    });

  loadSlots(serviceId);

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearInvalid(form);
    const dayOfWeek = form.day.value;
    const startTime = form.startTime.value;
    const endTime   = form.endTime.value;

    let bad = false;
    if (!startTime) { markInvalid(form.startTime.closest(".field"), "Start time required"); bad = true; }
    if (!endTime)   { markInvalid(form.endTime.closest(".field"),   "End time required"); bad = true; }
    // Enforce end > start — zero-length or reversed ranges are garbage.
    // String comparison is safe because both values come from a
    // <input type="time"> which always emits zero-padded "HH:MM".
    if (startTime && endTime && endTime <= startTime) {
      markInvalid(form.endTime.closest(".field"), "End must be after start"); bad = true;
    }
    if (bad) return;

    const unlock = lockSubmit(form, "Adding…");
    FurHireAPI.createAvailability(serviceId, { dayOfWeek, startTime, endTime })
      .then(() => {
        form.reset();
        toast("Slot added", "success");
        // Refresh the list inline so the user can keep adding.
        loadSlots(serviceId);
        unlock();
      })
      .catch(err => {
        showFormError(form, err.message);
        unlock();
      });
  });
});


/**
 * Render the current slots for a service with per-row Remove
 * buttons. Called on mount and after every add/remove.
 */
function loadSlots(serviceId) {
  const list = document.getElementById("slot-list");
  list.innerHTML = '<p class="empty">Loading…</p>';
  FurHireAPI.listAvailability(serviceId).then(slots => {
    if (!slots.length) {
      list.innerHTML = emptyState(
        "<strong>No slots yet</strong>Add a weekly availability window with the form above and customers can start booking."
      );
      return;
    }
    list.innerHTML = `<ul class="slot-list">${slots.map(s => `
      <li>
        <span class="day">${esc(s.dayOfWeek)}</span>
        <span>${esc(s.startTime)} – ${esc(s.endTime)}</span>
        <button type="button" class="btn small danger" data-delete-slot="${s.id}">Remove</button>
      </li>`).join("")}</ul>`;
    $all("[data-delete-slot]", list).forEach(btn => {
      btn.addEventListener("click", function () {
        FurHireAPI.deleteAvailability(this.getAttribute("data-delete-slot"))
          .then(() => { toast("Slot removed", "success"); loadSlots(serviceId); })
          .catch(err => toast(err.message, "error"));
      });
    });
  }).catch(err => {
    list.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
  });
}

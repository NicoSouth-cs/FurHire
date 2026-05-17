// =========================================================
// FurHire — Service listing detail page
// ---------------------------------------------------------
// Fetches the service, its availability, and its reviews in
// parallel and renders five sections: vacation banner (when
// the pet is on vacation), header (title/price/rating + CTA),
// description, pet info, weekly availability list, and reviews.
// No authentication required to view.
// =========================================================

/**
 * Page entry point. Reads `?id` from the URL, fetches the
 * service + availability + reviews in parallel, and renders
 * the five page sections (vacation banner, header, description,
 * pet, availability list, reviews preview).
 *
 * No auth required — this page is publicly viewable.
 */
document.addEventListener("DOMContentLoaded", function () {
  const banner   = document.getElementById("vacation-banner");
  const header   = document.getElementById("service-header");
  const descEl   = document.getElementById("service-description");
  const petEl    = document.getElementById("service-pet");
  const availEl  = document.getElementById("service-availability");
  const reviewsEl= document.getElementById("service-reviews");

  const id = qs("id");
  if (!id) {
    header.innerHTML = '<p class="empty">Missing service id.</p>';
    return;
  }

  // Skeleton placeholders so the page doesn't flash empty.
  header.innerHTML   = skeleton({ count: 1, variant: "row" });
  availEl.innerHTML  = '<p class="empty">Loading…</p>';
  reviewsEl.innerHTML= '<p class="empty">Loading…</p>';

  // Three cheap parallel requests — the enriched service payload
  // already contains pet/provider/rating aggregates, so we only
  // need follow-up calls for the expanded availability + reviews.
  Promise.all([
    FurHireAPI.getService(id),
    FurHireAPI.listAvailability(id),
    FurHireAPI.listReviews(id)
  ]).then(([svc, slots, reviews]) => {
    // --- Vacation banner (only when the pet is currently away) ---
    const onVacation = svc.pet
      && svc.pet.vacationMode
      && svc.pet.vacationUntil
      && svc.pet.vacationUntil >= todayIso();   // future-or-today only
    if (onVacation) {
      const until = formatDate(svc.pet.vacationUntil);
      // Inline SVG of a beach umbrella + sun in honey/coral. Replaces
      // the 🏖️ emoji which renders inconsistently across platforms.
      const vacationIcon = `
        <svg class="icon-svg" viewBox="0 0 36 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <circle cx="9" cy="9" r="4" fill="#e89a3c"/>
          <g stroke="#e89a3c" stroke-width="1.5" stroke-linecap="round">
            <line x1="9" y1="2" x2="9" y2="4"/>
            <line x1="9" y1="14" x2="9" y2="16"/>
            <line x1="2" y1="9" x2="4" y2="9"/>
            <line x1="14" y1="9" x2="16" y2="9"/>
          </g>
          <path d="M22 6 Q14 10 12 18 L32 18 Q30 10 22 6 Z" fill="#c4654b"/>
          <line x1="22" y1="6" x2="22" y2="32" stroke="#8a3f2c" stroke-width="2" stroke-linecap="round"/>
          <path d="M18 32 Q22 30 26 32" stroke="#8a3f2c" stroke-width="2" fill="none" stroke-linecap="round"/>
        </svg>`;
      banner.innerHTML = `
        <div class="vacation-banner" role="status">
          ${vacationIcon}
          <div class="text">
            <strong>This pet is on vacation</strong>
            <span class="muted small">Bookings will resume after ${esc(until)}.</span>
          </div>
        </div>`;
    } else {
      banner.innerHTML = "";
    }

    const ratingHtml = renderRatingSummary(svc.avgRating, svc.reviewCount);

    // --- Header with title, meta, and CTA ---
    // The CTA is disabled when on vacation so customers see why
    // they can't book before they fill out the request form.
    const ctaHtml = onVacation
      ? `<button type="button" class="btn vacation-disabled" disabled aria-disabled="true" title="Pet is on vacation until ${esc(svc.pet.vacationUntil)}">Request Booking</button>`
      : `<a class="btn" href="booking-request.html?serviceId=${svc.id}">Request Booking</a>`;
    header.innerHTML = `
      <div class="page-head">
        <div>
          <span class="category">${esc(svc.category)}</span>
          <h1>${esc(svc.title)}</h1>
          <p>$${esc(svc.price)} • ${esc(svc.duration)} minutes • ${ratingHtml}</p>
        </div>
        ${ctaHtml}
      </div>
    `;

    // --- Description card ---
    descEl.innerHTML = `<p>${esc(svc.description)}</p>`;

    // --- Pet + provider card ---
    // svc.provider can be null if the pet was deleted (services
    // soft-remove on pet delete, but `pet_id` becomes null via
    // ON DELETE SET NULL). Guard accordingly.
    const providerLink = svc.provider
      ? `<a href="provider.html?id=${svc.provider.id}">${esc(svc.provider.name)}</a>`
      : '<span class="muted">Unknown provider</span>';
    petEl.innerHTML = svc.pet
      ? `<h3>${esc(svc.pet.name)}</h3>
         <p class="muted small">${esc(svc.pet.species)} • Provider: ${providerLink}</p>
         <p>${esc(svc.pet.description || "")}</p>`
      : '<p class="empty">Pet information unavailable.</p>';

    // --- Availability list ---
    availEl.innerHTML = slots.length
      ? `<ul class="slot-list">${slots.map(a =>
          `<li><span class="day">${esc(a.dayOfWeek)}</span><span>${esc(a.startTime)} – ${esc(a.endTime)}</span></li>`).join("")}</ul>`
      : '<p class="empty">No availability has been set yet.</p>';

    // --- Reviews (first 3 inline; link to full list when there are more) ---
    if (!reviews.length) {
      reviewsEl.innerHTML = '<p class="empty">No reviews yet.</p>';
    } else {
      const shown = reviews.slice(0, 3).map(renderReview).join("");
      const more = reviews.length > 3
        ? `<p class="see-all"><a href="service-reviews.html?id=${svc.id}">See all ${reviews.length} reviews →</a></p>`
        : "";
      reviewsEl.innerHTML = shown + more;
    }
  }).catch(err => {
    header.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
    availEl.innerHTML = "";
    reviewsEl.innerHTML = "";
  });
});


/**
 * Today's date as a YYYY-MM-DD string in UTC. Matches the backend's
 * comparison basis (`new Date().toISOString().slice(0,10)`) so the
 * banner shows/hides at the same moment the API starts/stops
 * accepting bookings — even for users west of UTC.
 */
function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// =========================================================
// FurHire — Provider (public profile) page
// ---------------------------------------------------------
// Reads ?id=<userId> from the URL, fetches the provider's
// public profile (name + active listings) and renders a
// header block with an aggregate rating plus a card grid
// that reuses the same markup as the marketplace home page.
// No authentication required to view.
// =========================================================


/**
 * Page entry point. Loads the provider profile, computes a
 * weighted aggregate rating across their services, and renders
 * the header + listing grid.
 */
document.addEventListener("DOMContentLoaded", function () {
  const headerEl = document.getElementById("provider-header");
  const gridEl   = document.getElementById("provider-services");

  const id = qs("id");
  if (!id) {
    headerEl.innerHTML = '<p class="empty">Missing provider id.</p>';
    return;
  }

  FurHireAPI.getProvider(id)
    .then(p => render(headerEl, gridEl, p))
    .catch(err => {
      headerEl.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
      gridEl.innerHTML = "";
    });
});


/**
 * Compute a weighted average rating across the provider's
 * services. Each service is weighted by its reviewCount so a
 * single 5-star review doesn't outrank a service with many
 * solid 4-star reviews.
 *
 * @param {Array<object>} services — enriched service rows
 * @returns {{ rating: number|null, totalReviews: number }}
 */
function computeAggregateRating(services) {
  let totalReviews = 0;
  let weightedSum = 0;
  services.forEach(s => {
    if (s.avgRating != null && s.reviewCount > 0) {
      totalReviews += s.reviewCount;
      weightedSum  += s.avgRating * s.reviewCount;
    }
  });
  return {
    rating: totalReviews ? (weightedSum / totalReviews) : null,
    totalReviews
  };
}


/**
 * Render the provider header (name, listing count, aggregate
 * rating) and the service grid. Reuses utils.js#renderServiceCard
 * for grid items so the visual matches the home marketplace.
 *
 * @param {HTMLElement} headerEl
 * @param {HTMLElement} gridEl
 * @param {object} p — provider object { id, name, services }
 */
function render(headerEl, gridEl, p) {
  const { rating, totalReviews } = computeAggregateRating(p.services);
  const ratingHtml = renderRatingSummary(rating, totalReviews);
  const count = p.services.length;

  headerEl.innerHTML = `
    <div>
      <h1>${esc(p.name)}</h1>
      <p>${count} active listing${count === 1 ? "" : "s"} • ${ratingHtml}</p>
    </div>
  `;

  gridEl.innerHTML = count
    ? p.services.map(renderServiceCard).join("")
    : '<p class="empty">This provider has no active listings.</p>';
}

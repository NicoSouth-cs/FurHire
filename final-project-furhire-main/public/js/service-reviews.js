// =========================================================
// FurHire — Service Reviews (full list) page
// ---------------------------------------------------------
// Paired with service-detail.html, which shows the first
// three reviews inline. This page renders every review for
// the service along with a header that links back to the
// listing. No authentication required to view.
// =========================================================


/**
 * Page entry point. Fetches the service + its reviews in
 * parallel and renders the back-link header and full list.
 */
document.addEventListener("DOMContentLoaded", function () {
  const headerEl = document.getElementById("reviews-header");
  const listEl   = document.getElementById("reviews-list");

  const id = qs("id");
  if (!id) {
    headerEl.innerHTML = '<p class="empty">Missing service id.</p>';
    return;
  }

  Promise.all([
    FurHireAPI.getService(id),
    FurHireAPI.listReviews(id)
  ])
    .then(([svc, reviews]) => render(headerEl, listEl, svc, reviews))
    .catch(err => {
      headerEl.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
    });
});


/**
 * Render the back-link / aggregate-rating header plus the full
 * review list. Reuses utils.js#renderRatingSummary and
 * utils.js#renderReview so visuals match the inline preview on
 * service-detail.html.
 *
 * @param {HTMLElement} headerEl
 * @param {HTMLElement} listEl
 * @param {object} svc — enriched service object
 * @param {Array<object>} reviews — review rows
 */
function render(headerEl, listEl, svc, reviews) {
  const ratingHtml = renderRatingSummary(svc.avgRating, svc.reviewCount);

  headerEl.innerHTML = `
    <div>
      <p class="muted small"><a href="service-detail.html?id=${svc.id}">← Back to ${esc(svc.title)}</a></p>
      <h1>Reviews</h1>
      <p>${ratingHtml}</p>
    </div>
  `;

  listEl.innerHTML = reviews.length
    ? reviews.map(renderReview).join("")
    : emptyState("<strong>No reviews yet</strong>This service hasn't been reviewed.");
}

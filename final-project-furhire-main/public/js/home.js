// =========================================================
// FurHire — Home / Browse Services page
// ---------------------------------------------------------
// Strategy: fetch every active service ONCE on page load and do
// every subsequent filter/sort client-side. The dataset is
// small (dozens of rows) so this is way faster than round-
// tripping for each filter change.
// =========================================================

// Full cached list. Populated once by loadServices() then
// filtered/sorted in-memory by render() on every change.
let ALL_SERVICES = [];


/**
 * Page entry point. Loads every active service once, populates
 * the category + species dropdowns from the unique values in
 * the data, and wires the live filter/search/sort handlers.
 *
 * No auth required — this page is publicly viewable.
 */
document.addEventListener("DOMContentLoaded", function () {
  const searchInput   = document.getElementById("search");
  const searchForm    = document.getElementById("search-form");
  const catSelect     = document.getElementById("filter-category");
  const speciesSelect = document.getElementById("filter-species");
  const priceSelect   = document.getElementById("filter-price");
  const sortSelect    = document.getElementById("sort-by");

  loadServices();

  // Submit applies the search box value alongside the rest of
  // the filters. We prevent default to stay on the SPA page.
  if (searchForm) {
    searchForm.addEventListener("submit", function (e) {
      e.preventDefault();
      render();
    });
  }

  // Live re-render on dropdown change — no "Apply" needed.
  [catSelect, speciesSelect, priceSelect, sortSelect].forEach(el => {
    if (el) el.addEventListener("change", render);
  });

  // Debounce live search so we don't re-render on every keystroke
  // when typing fast. 150ms feels instant but coalesces bursts.
  if (searchInput) {
    searchInput.addEventListener("input", debounce(render, 150));
  }
});


/**
 * Title-case a species string and collapse whitespace, so
 * "dog", "DOG", "  Dog " all canonicalize to "Dog". Mirrors the
 * backend's models/petModel.js#normalizeSpecies so the dropdown
 * in this page matches what the API has stored.
 *
 * The `[\/\\]+$` strip removes accidental trailing slashes (some
 * users type "Dog/" when listing a mixed breed) so they don't
 * become a separate option in the dropdown.
 */
function normalizeSpecies(species) {
  return String(species || "")
    .trim()
    .replace(/[\/\\]+$/g, "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}


/**
 * Fetch all active services, populate the category + species
 * dropdowns from the unique values present, then do an initial render.
 */
function loadServices() {
  const grid = document.getElementById("services-grid");
  grid.innerHTML = skeleton({ count: 6, variant: "card" });

  FurHireAPI.listServices({})
    .then(list => {
      ALL_SERVICES = list;
      populateCategoryOptions(list);
      populateSpeciesOptions(list);
      render();
    })
    .catch(err => {
      grid.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
    });
}


/**
 * Derive the category dropdown options from the server data.
 * Keeps the list in sync even as new categories are added
 * (no hardcoded enum to maintain).
 */
function populateCategoryOptions(list) {
  const sel = document.getElementById("filter-category");
  if (!sel) return;
  const cats = Array.from(new Set(list.map(s => s.category).filter(Boolean))).sort();
  sel.innerHTML = `<option value="">All categories</option>` +
    cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
}


/**
 * Derive the species dropdown options. Normalizes each species
 * before deduping so "dog"/"Dog"/"DOG" collapse into one entry.
 */
function populateSpeciesOptions(list) {
  const sel = document.getElementById("filter-species");
  if (!sel) return;
  const species = new Set();
  list.forEach(s => {
    const clean = normalizeSpecies(s.pet && s.pet.species);
    if (clean) species.add(clean);
  });
  const sorted = Array.from(species).sort();
  sel.innerHTML = `<option value="">All species</option>` +
    sorted.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
}


/** Snapshot the current filter + sort state from the DOM. */
function currentFilters() {
  return {
    q:        ($("#search") && $("#search").value || "").trim().toLowerCase(),
    category: $("#filter-category") ? $("#filter-category").value : "",
    species:  $("#filter-species") ? $("#filter-species").value : "",
    price:    $("#filter-price") ? $("#filter-price").value : "",
    sort:     $("#sort-by") ? $("#sort-by").value : "default"
  };
}


/**
 * Apply the search/filter/sort filters to a service list.
 * Pure function of (list, filters) — easy to test.
 */
function applyFilters(list, f) {
  let out = list.slice();

  if (f.q) {
    out = out.filter(s =>
      String(s.title || "").toLowerCase().includes(f.q) ||
      String(s.category || "").toLowerCase().includes(f.q) ||
      String(s.description || "").toLowerCase().includes(f.q) ||
      String((s.pet && s.pet.name) || "").toLowerCase().includes(f.q) ||
      String((s.pet && s.pet.species) || "").toLowerCase().includes(f.q)
    );
  }
  if (f.category) {
    out = out.filter(s => s.category === f.category);
  }
  if (f.species) {
    out = out.filter(s => normalizeSpecies(s.pet && s.pet.species) === f.species);
  }

  // Price buckets mirror the <option> values in index.html. Boundary
  // at $25 / $50 / $100 is handled by the inclusive lower bound +
  // exclusive upper bound (except the top open-ended one).
  if (f.price === "under25")   out = out.filter(s => s.price <  25);
  if (f.price === "25to50")    out = out.filter(s => s.price >= 25 && s.price <= 50);
  if (f.price === "50to100")   out = out.filter(s => s.price >  50 && s.price <= 100);
  if (f.price === "over100")   out = out.filter(s => s.price >  100);

  switch (f.sort) {
    case "priceAsc":  out.sort((a, b) => a.price - b.price); break;
    case "priceDesc": out.sort((a, b) => b.price - a.price); break;
    // Highest avg rating first. Missing ratings sort to the bottom via (… || 0).
    case "rating":    out.sort((a, b) => (b.avgRating || 0) - (a.avgRating || 0)); break;
    // Latest-created first — IDs are auto-incremented so higher = newer.
    case "newest":    out.sort((a, b) => b.id - a.id); break;
  }
  return out;
}


/** Replace the grid's contents with filtered/sorted cards. */
function render() {
  const grid = document.getElementById("services-grid");
  const filtered = applyFilters(ALL_SERVICES, currentFilters());

  if (!filtered.length) {
    grid.innerHTML = emptyState(
      "<strong>No services match your filters.</strong>Try clearing a filter or browsing all categories."
    );
    return;
  }
  grid.innerHTML = filtered.map(renderServiceCard).join("");
}

// =========================================================
// FurHire — My Pets + per-pet Service management
// ---------------------------------------------------------
// This is the provider hub: one card per pet the user owns,
// with an inline list of services attached to each. From here
// you can:
//   - Create / edit / delete pets
//   - Create / edit / delete services  (deletion is soft)
//   - Jump into a service's availability management
// =========================================================

/**
 * Page entry point. Aborts via auth redirect if not signed
 * in; otherwise kicks off the initial pets-list render.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;
  load();
});

/**
 * Load (and reload) the full pets + services view. Called on
 * mount and after every delete so the UI stays fresh without
 * ad-hoc DOM surgery.
 */
function load() {
  const container = document.getElementById("pets-list");
  container.innerHTML = '<p class="empty">Loading…</p>';

  // Parallel fetch. The services endpoint returns every service
  // in the marketplace — we filter to the user's own pets here.
  Promise.all([
    FurHireAPI.listPets(),
    FurHireAPI.listServices()
  ]).then(([pets, allServices]) => {
    if (!pets.length) {
      container.innerHTML = emptyState(
        "<strong>No pets yet</strong>Register a pet to start offering services in the marketplace.",
        '<a class="btn" href="pet-form.html">Add your first pet</a>'
      );
      return;
    }
    container.innerHTML = pets.map(p => renderPet(p, allServices.filter(s => s.petId === p.id))).join("");
    bindActions(container);
  }).catch(err => {
    container.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
  });
}

/** One card per pet, with nested service list and action buttons. */
function renderPet(p, services) {
  return `
    <div class="card pet-card">
      <div class="pet-head">
        <div>
          <h3>${esc(p.name)}</h3>
          <p class="muted small">${esc(p.species)}</p>
        </div>
        <div class="form-actions">
          <a class="btn small" href="service-form.html?petId=${p.id}">+ New service</a>
          <a class="btn small secondary" href="pet-form.html?id=${p.id}">Edit pet</a>
          <button type="button" class="btn small danger" data-delete-pet="${p.id}">Delete pet</button>
        </div>
      </div>

      <p>${esc(p.description || "No description yet.")}</p>

      <h4 class="sub-head">Services</h4>
      ${services.length ? renderServiceList(services) : '<p class="empty">No services listed for this pet yet.</p>'}
    </div>
  `;
}

/** Inline service rows under a pet card. */
function renderServiceList(services) {
  return `
    <ul class="svc-list">
      ${services.map(s => `
        <li>
          <div class="svc-meta">
            <strong>${esc(s.title)}</strong>
            <span class="muted small">${esc(s.category)} • $${esc(s.price)} • ${esc(s.duration)} min</span>
          </div>
          <div class="svc-actions">
            <a class="btn small" href="service-detail.html?id=${s.id}">View</a>
            <a class="btn small secondary" href="service-form.html?id=${s.id}">Edit</a>
            <a class="btn small secondary" href="availability.html?serviceId=${s.id}">Availability</a>
            <button type="button" class="btn small danger" data-delete-svc="${s.id}">Delete</button>
          </div>
        </li>
      `).join("")}
    </ul>
  `;
}

/** Wire the Delete buttons. Called after innerHTML swap so new nodes are live. */
function bindActions(root) {
  $all("[data-delete-pet]", root).forEach(btn => {
    btn.addEventListener("click", function () {
      const id = this.getAttribute("data-delete-pet");
      FurHireModal.confirm({
        title: "Delete this pet?",
        // Cascade-awareness: remind the user their services go too.
        message: "Any services linked to this pet will also be removed. This cannot be undone.",
        confirmLabel: "Delete pet",
        danger: true
      }).then(ok => {
        if (!ok) return;
        FurHireAPI.deletePet(id)
          .then(() => { toast("Pet deleted", "success"); load(); })
          .catch(err => toast(err.message, "error"));
      });
    });
  });

  $all("[data-delete-svc]", root).forEach(btn => {
    btn.addEventListener("click", function () {
      const id = this.getAttribute("data-delete-svc");
      FurHireModal.confirm({
        title: "Delete this listing?",
        message: "It will no longer appear in the marketplace. This cannot be undone.",
        confirmLabel: "Delete listing",
        danger: true
      }).then(ok => {
        if (!ok) return;
        FurHireAPI.deleteService(id)
          .then(() => { toast("Service deleted", "success"); load(); })
          .catch(err => toast(err.message, "error"));
      });
    });
  });
}

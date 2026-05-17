// =========================================================
// FurHire — Admin moderation panel
// ---------------------------------------------------------
// Two sections: services (including removed) and users
// (including suspended). Admins can soft-remove listings and
// suspend / reinstate users. Non-admins that somehow land on
// this page see an access-denied message — but the real gate
// is server-side via requireAdmin.
// =========================================================

/**
 * Page entry point. Aborts via auth redirect if not signed in.
 * Non-admin users that still land here see an access-denied
 * banner — but the real gate is server-side via requireAdmin.
 * Admins kick off the parallel services + users table loads.
 */
document.addEventListener("DOMContentLoaded", function () {
  const user = requireAuth();
  if (!user) return;
  if (!user.isAdmin) {
    document.getElementById("admin-root").innerHTML =
      '<p class="empty">Administrator privileges are required to access this page.</p>';
    return;
  }
  loadAll();
});


/** Load both tables on mount. Each section refreshes independently after actions. */
function loadAll() {
  loadServices();
  loadUsers();
}


/**
 * Render the services table. Admin-only endpoint returns every
 * service (public + removed) so we can toggle a status pill on
 * each row.
 */
function loadServices() {
  const el = document.getElementById("admin-services");
  el.innerHTML = skeleton({ count: 4, variant: "row" });
  FurHireAPI.adminListServices().then(list => {
    if (!list.length) {
      el.innerHTML = emptyState("<strong>No services yet</strong>The marketplace is empty.");
      return;
    }
    el.innerHTML = `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Title</th><th>Category</th><th>Pet</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>${list.map(s => `
            <tr>
              <td>${esc(s.title)}</td>
              <td>${esc(s.category)}</td>
              <td>${esc(s.pet ? s.pet.name : "—")}</td>
              <td>${s.removed ? '<span class="badge declined">removed</span>' : '<span class="badge accepted">active</span>'}</td>
              <td>${!s.removed ? `<button type="button" class="btn small danger" data-remove="${s.id}">Remove listing</button>` : "—"}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;
    bindConfirmAction(el, "data-remove", {
      title: "Remove this listing?",
      message: "It will no longer appear in the marketplace. Existing bookings remain accessible from the admin view.",
      confirmLabel: "Remove listing",
      danger: true
    }, FurHireAPI.adminRemoveService, "Listing removed", loadServices);
  }).catch(err => { el.innerHTML = `<p class="empty">${esc(err.message)}</p>`; });
}


/** Render the users table with suspend/reinstate actions. */
function loadUsers() {
  const el = document.getElementById("admin-users");
  el.innerHTML = skeleton({ count: 4, variant: "row" });
  FurHireAPI.adminListUsers().then(list => {
    el.innerHTML = `
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>Name</th><th>Email</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>${list.map(u => `
            <tr>
              <td>${esc(u.name)}${u.isAdmin ? ' <span class="badge completed">admin</span>' : ""}</td>
              <td>${esc(u.email)}</td>
              <td>${u.suspended ? '<span class="badge declined">suspended</span>' : '<span class="badge accepted">active</span>'}</td>
              <td>${renderUserActions(u)}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;
    bindConfirmAction(el, "data-suspend", {
      title: "Suspend this user?",
      message: "They will be signed out of the API and unable to book or list services until reinstated.",
      confirmLabel: "Suspend user",
      danger: true
    }, FurHireAPI.adminSuspendUser, "User suspended", loadUsers);

    bindConfirmAction(el, "data-unsuspend", {
      title: "Reinstate this user?",
      message: "They will regain full access to FurHire.",
      confirmLabel: "Reinstate user"
    }, FurHireAPI.adminUnsuspendUser, "User reinstated", loadUsers);
  }).catch(err => { el.innerHTML = `<p class="empty">${esc(err.message)}</p>`; });
}


/**
 * Action cell for the users table. Admins don't render any
 * destructive button (prevents accidental self-demotion).
 */
function renderUserActions(u) {
  if (u.isAdmin) return "—";
  return u.suspended
    ? `<button type="button" class="btn small" data-unsuspend="${u.id}">Reinstate</button>`
    : `<button type="button" class="btn small danger" data-suspend="${u.id}">Suspend</button>`;
}


/**
 * Wire every `[data-attribute]` button under `root` to a confirm
 * dialog → API call → toast → reload pipeline. Centralizes the
 * boilerplate so adding a new admin action is a single call.
 *
 * @param {HTMLElement} root          — scope to look for buttons under
 * @param {string} attr               — data attribute holding the target id (e.g. "data-suspend")
 * @param {object} modalOpts          — options forwarded to FurHireModal.confirm
 * @param {(id: string) => Promise}  apiCall   — API method to invoke on confirm
 * @param {string} successMsg         — toast message on success
 * @param {() => void} onSuccess      — re-render hook
 */
function bindConfirmAction(root, attr, modalOpts, apiCall, successMsg, onSuccess) {
  $all(`[${attr}]`, root).forEach(btn => {
    btn.addEventListener("click", function () {
      const id = this.getAttribute(attr);
      FurHireModal.confirm(modalOpts).then(ok => {
        if (!ok) return;
        apiCall(id)
          .then(() => { toast(successMsg, "success"); onSuccess(); })
          .catch(err => toast(err.message, "error"));
      });
    });
  });
}

// =========================================================
// FurHire — Dashboard
// ---------------------------------------------------------
// Unified customer + provider overview. Four stat tiles:
//   1. # pets owned by the user
//   2. # active services attached to those pets
//   3. # bookings the user has placed as a customer
//   4. # pending requests waiting on the user as a provider
//
// Data is fetched in parallel. Each Promise has a .catch that
// short-circuits to an empty array so a single failing call
// doesn't leave the whole dashboard stuck on "—".
// =========================================================

/**
 * Page entry point. Aborts via auth redirect if not signed in;
 * otherwise fetches the four data sources for the stat tiles
 * in parallel and renders them. Each fetch is independently
 * .catch()'d so a single failure doesn't blank the whole
 * dashboard — the user just gets a non-blocking error toast.
 */
document.addEventListener("DOMContentLoaded", function () {
  const user = requireAuth();
  if (!user) return;

  // Initial skeletons so the user sees activity immediately.
  ["stat-pets", "stat-services", "stat-bookings", "stat-requests"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '<span class="skeleton stat" aria-hidden="true"></span>';
  });

  // Track per-call failures so we can warn the user once if any
  // tile silently fell back to zero. Every promise still resolves
  // so the rest of the dashboard renders fine.
  let hadError = false;
  const swallow = () => { hadError = true; return []; };

  Promise.all([
    FurHireAPI.listPets().catch(swallow),               // for #pets + filtering services
    FurHireAPI.listCustomerBookings().catch(swallow),   // #bookings
    FurHireAPI.listProviderBookings().catch(swallow),   // #requests (filter to pending)
    FurHireAPI.listServices().catch(swallow)            // #services (filter to user's pets)
  ]).then(([pets, myBookings, incoming, allServices]) => {
    setStat("stat-pets", pets.length);
    setStat("stat-bookings", myBookings.length);
    // Only pending requests count toward "attention needed" tile.
    setStat("stat-requests", incoming.filter(b => b.status === "pending").length);

    // The services endpoint returns every service in the marketplace;
    // filter to just those on the user's own pets.
    const myPetIds = pets.map(p => p.id);
    setStat("stat-services", allServices.filter(s => myPetIds.includes(s.petId)).length);

    if (hadError) toast("Some dashboard data couldn't be loaded.", "error");
  });
});


/** Replace a stat tile's contents with the given count (skeleton-safe). */
function setStat(id, n) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(n);
}

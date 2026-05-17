// =========================================================
// FurHire — Mock API
// ---------------------------------------------------------
// Simulates the real backend using localStorage. Shapes and
// method signatures match api.js exactly so pages can be
// written against a single interface — page scripts only ever
// call FurHireAPI.*, never FurHireMockAPI.* directly.
//
// Toggle MOCK_MODE in config.js to swap implementations.
// `mock-api.js` must load BEFORE `api.js` so the IIFE in api.js
// can read window.FurHireMockAPI when wiring up the export.
// =========================================================

(function () {
  // Short-circuit when the real backend is in use. Every page loads
  // this script (HTML <script> tags don't conditionally include),
  // but there's no reason to run the seed/setup logic when api.js
  // is going to use the real REST endpoints. Skipping saves a few
  // ms per page load and keeps localStorage clean of mock state.
  if (!window.FURHIRE_CONFIG || !window.FURHIRE_CONFIG.MOCK_MODE) {
    window.FurHireMockAPI = null;
    return;
  }

  const KEY = window.FURHIRE_CONFIG.STORAGE.MOCK_DB;


  // =========================================================
  // DB bootstrap
  // =========================================================

  /**
   * Load the mock DB from localStorage, seeding it on first
   * launch (or after corruption). Wrapped in try/catch because
   * a hand-edited or partially-written localStorage entry can
   * make JSON.parse throw — we'd rather reseed than crash every
   * page on the site.
   */
  function loadDb() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (_) {}
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch (_) {
        // Corrupt blob — drop it and fall through to reseed.
        try { localStorage.removeItem(KEY); } catch (_) {}
      }
    }
    const db = seedDb();
    saveDb(db);
    return db;
  }

  /** Persist the mock DB. Swallows quota errors silently. */
  function saveDb(db) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (_) {}
  }

  /**
   * Next integer ID for a collection. Finds the max existing id
   * and adds one — good enough for a single-user mock where IDs
   * don't need to be globally unique across tabs.
   */
  function nextId(arr) {
    return arr.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1;
  }

  /** Current timestamp in ISO 8601 for createdAt fields. */
  function nowIso() { return new Date().toISOString(); }


  // =========================================================
  // Normalizers (mirror backend models/petModel.js)
  // =========================================================

  /**
   * Title-case a species string and collapse whitespace, so
   * "dog", "DOG", "  Dog " all canonicalize to "Dog". Keeps
   * the species filter on the home page from showing dupes.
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
   * Coerce vacation inputs into a clean shape:
   *   - mode false → until forced to null
   *   - mode true  → until is the trimmed string (or null if missing)
   * Mirrors models/petModel.js#normalizeVacation in the backend so
   * the mock and real APIs behave identically.
   */
  function normalizeVacation(vacationMode, vacationUntil) {
    const mode = !!vacationMode;
    if (!mode) return { vacationMode: false, vacationUntil: null };
    return {
      vacationMode: true,
      vacationUntil: vacationUntil ? String(vacationUntil).trim() : null
    };
  }


  // =========================================================
  // Seed data
  // ---------------------------------------------------------
  // Reflects the three personas from the design proposal (pp. 12-14):
  //   Alex   — Pet Service Provider (single trained dog)
  //   Jamie  — Customer (planning events)
  //   Morgan — Experienced Provider with multiple pets
  // Plus a Customer (Taylor) and an Administrator.
  // Bookings intentionally cover every status so each page has data.
  // =========================================================

  function seedDb() {
    const t = nowIso();
    return {
      users: [
        { id: 1, name: "Alex Cruz",     email: "alex@furhire.test",   suspended: false, createdAt: t, isAdmin: false },
        { id: 2, name: "Jamie Lee",     email: "jamie@furhire.test",  suspended: false, createdAt: t, isAdmin: false },
        { id: 3, name: "Morgan Patel",  email: "morgan@furhire.test", suspended: false, createdAt: t, isAdmin: false },
        { id: 4, name: "Taylor Kim",    email: "taylor@furhire.test", suspended: false, createdAt: t, isAdmin: false },
        { id: 5, name: "Admin",         email: "admin@furhire.test",  suspended: false, createdAt: t, isAdmin: true  }
      ],
      pets: [
        // Alex — single dog
        { id: 1, userId: 1, name: "Rex",    species: "Dog",    description: "Trained golden retriever who performs a 20-trick routine and loves meeting new people at events.", vacationMode: false, vacationUntil: null },
        // Morgan — multi-pet owner (dog + parrot)
        { id: 2, userId: 3, name: "Luna",   species: "Dog",    description: "Certified therapy dog — gentle, patient, great with kids and seniors.", vacationMode: false, vacationUntil: null },
        { id: 3, userId: 3, name: "Kiwi",   species: "Parrot", description: "Talking macaw with a 60-phrase vocabulary — a hit at birthday parties and school visits.", vacationMode: false, vacationUntil: null },
        // Jamie — a customer who also added a pet to try listing a service later
        { id: 4, userId: 2, name: "Biscuit",species: "Cat",    description: "Calm Maine Coon who enjoys short companionship visits.", vacationMode: false, vacationUntil: null }
      ],
      services: [
        // Rex (Alex)
        { id: 1, petId: 1, title: "Birthday Party Trick Show", category: "Entertainment",
          description: "Rex performs a 20-trick routine perfect for kids' parties and small gatherings. Includes jumps, weave-poles, and crowd interaction.",
          price: 75, duration: 45, removed: false },
        { id: 2, petId: 1, title: "Meet-the-Dog School Visit", category: "Education",
          description: "A friendly classroom visit that teaches kids about responsible pet care with live demonstrations.",
          price: 60, duration: 30, removed: false },
        // Luna (Morgan)
        { id: 3, petId: 2, title: "Therapy Comfort Visit", category: "Comfort",
          description: "A calm in-home or facility visit for companionship, relaxation, and stress relief.",
          price: 40, duration: 60, removed: false },
        { id: 4, petId: 2, title: "Reading Buddy Session", category: "Education",
          description: "Luna sits patiently while children read aloud — a gentle confidence-builder.",
          price: 35, duration: 30, removed: false },
        // Kiwi (Morgan)
        { id: 5, petId: 3, title: "Talking Parrot Meet & Greet", category: "Entertainment",
          description: "Kiwi chats with guests using a 60-phrase vocabulary — perfect for unusual event experiences.",
          price: 50, duration: 30, removed: false },
        // A previously-removed listing so admin view has variety
        { id: 6, petId: 1, title: "Old Listing (discontinued)", category: "Entertainment",
          description: "This listing is no longer active.",
          price: 20, duration: 15, removed: true }
      ],
      availability: [
        // Rex — Birthday Party Trick Show
        { id: 1, serviceId: 1, dayOfWeek: "Sat", startTime: "10:00", endTime: "17:00" },
        { id: 2, serviceId: 1, dayOfWeek: "Sun", startTime: "12:00", endTime: "17:00" },
        // Rex — School Visit
        { id: 3, serviceId: 2, dayOfWeek: "Tue", startTime: "09:00", endTime: "14:00" },
        { id: 4, serviceId: 2, dayOfWeek: "Thu", startTime: "09:00", endTime: "14:00" },
        // Luna — Therapy
        { id: 5, serviceId: 3, dayOfWeek: "Mon", startTime: "09:00", endTime: "12:00" },
        { id: 6, serviceId: 3, dayOfWeek: "Wed", startTime: "13:00", endTime: "17:00" },
        // Luna — Reading Buddy
        { id: 7, serviceId: 4, dayOfWeek: "Sat", startTime: "10:00", endTime: "13:00" },
        // Kiwi — Meet & Greet
        { id: 8, serviceId: 5, dayOfWeek: "Fri", startTime: "15:00", endTime: "19:00" },
        { id: 9, serviceId: 5, dayOfWeek: "Sat", startTime: "11:00", endTime: "15:00" }
      ],
      bookings: [
        // completed — Jamie + Luna therapy (reviewed)
        { id: 1, serviceId: 3, customerId: 2, date: "2026-03-02", startTime: "10:00", status: "completed" },
        // completed — Taylor + Kiwi (reviewed)
        { id: 2, serviceId: 5, customerId: 4, date: "2026-03-13", startTime: "16:00", status: "completed" },
        // accepted / upcoming — Jamie + Rex party
        { id: 3, serviceId: 1, customerId: 2, date: "2026-04-18", startTime: "14:00", status: "accepted" },
        // pending — Taylor + Rex school visit (needs provider decision)
        { id: 4, serviceId: 2, customerId: 4, date: "2026-04-14", startTime: "10:00", status: "pending" },
        // pending — Jamie + Luna reading buddy
        { id: 5, serviceId: 4, customerId: 2, date: "2026-04-11", startTime: "11:00", status: "pending" },
        // declined — Taylor requested an already-booked slot
        { id: 6, serviceId: 1, customerId: 4, date: "2026-04-19", startTime: "15:00", status: "declined" },
        // cancelled — Jamie cancelled an early request
        { id: 7, serviceId: 5, customerId: 2, date: "2026-04-10", startTime: "15:30", status: "cancelled" }
      ],
      reviews: [
        { id: 1, bookingId: 1, rating: 5, comment: "Luna was wonderfully calm — highly recommend the therapy visit.", createdAt: t },
        { id: 2, bookingId: 2, rating: 4, comment: "Kiwi stole the show at our office party. Great entertainment.", createdAt: t }
      ]
    };
  }

  /** Wipe the mock DB and reseed. Used by the "Reset demo" nav action. */
  function resetDb() {
    try { localStorage.removeItem(KEY); } catch (_) {}
    return loadDb();
  }


  // =========================================================
  // Helpers
  // =========================================================

  function ok(data) { return Promise.resolve(data); }
  function fail(msg) { return Promise.reject(new Error(msg)); }

  /** Read the cached user object from localStorage, defensively. */
  function currentUser() {
    try {
      const raw = localStorage.getItem(window.FURHIRE_CONFIG.STORAGE.USER);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  /** Throw if no user is logged in. Routes call this at the top. */
  function requireUser() {
    const u = currentUser();
    if (!u) throw new Error("Not authenticated");
    return u;
  }

  /** Throw if the user is not an admin. */
  function requireAdmin() {
    const u = requireUser();
    if (!u.isAdmin) throw new Error("Admin privileges required");
    return u;
  }

  /**
   * Wrap a function in a Promise so any synchronous throw from
   * requireUser/requireAdmin becomes a rejected promise. Reduces
   * try/catch boilerplate at every admin endpoint below.
   */
  function guarded(fn) {
    try { return fn(); } catch (e) { return fail(e.message); }
  }


  // =========================================================
  // Auth + profile
  // ---------------------------------------------------------
  // The real backend uses Google OAuth; mock mode has no login
  // flow — tests/dev write whatever user they need into
  // localStorage directly.
  // =========================================================

  function getCurrentUser() {
    const u = currentUser();
    return u ? ok(u) : fail("Not authenticated");
  }

  /** Strip private fields from a user row before returning to clients. */
  function publicUser(u) {
    return { id: u.id, name: u.name, email: u.email, suspended: u.suspended, createdAt: u.createdAt, isAdmin: !!u.isAdmin };
  }

  function updateProfile(data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const row = db.users.find(x => x.id === u.id);
      if (!row) return fail("User not found");
      if (!data.name || !data.name.trim()) return fail("Name is required");
      row.name = data.name.trim();
      saveDb(db);
      const updated = publicUser(row);
      // Keep localStorage user in sync so the nav greeting refreshes.
      try { localStorage.setItem(window.FURHIRE_CONFIG.STORAGE.USER, JSON.stringify(updated)); } catch (_) {}
      return ok(updated);
    });
  }


  // =========================================================
  // Services
  // =========================================================

  function listServices(opts) {
    const db = loadDb();
    const q = ((opts && opts.q) || "").toLowerCase();
    let list = db.services.filter(s => !s.removed);
    if (q) {
      list = list.filter(s =>
        s.title.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      );
    }
    list = list.map(s => enrichService(db, s));
    return ok(list);
  }

  function getService(id) {
    const db = loadDb();
    const s = db.services.find(x => x.id === Number(id) && !x.removed);
    if (!s) return fail("Service not found");
    return ok(enrichService(db, s));
  }

  /**
   * Public provider profile: name + every active service they own.
   * Mirrors GET /api/providers/:id — suspended users return a 404.
   */
  function getProvider(id) {
    const db = loadDb();
    const u = db.users.find(x => x.id === Number(id));
    if (!u || u.suspended) return fail("Provider not found");
    const myPetIds = db.pets.filter(p => p.userId === u.id).map(p => p.id);
    const services = db.services
      .filter(s => !s.removed && myPetIds.includes(s.petId))
      .map(s => enrichService(db, s));
    return ok({ id: u.id, name: u.name, services });
  }

  /**
   * Decorate a raw service row with nested pet, provider, and
   * review aggregates. Includes the pet's vacation state so the
   * frontend can render banners and pills.
   */
  function enrichService(db, s) {
    const pet = db.pets.find(p => p.id === s.petId);
    const provider = pet ? db.users.find(u => u.id === pet.userId) : null;
    const bookingIds = db.bookings.filter(b => b.serviceId === s.id).map(b => b.id);
    const reviews = db.reviews.filter(r => bookingIds.includes(r.bookingId));
    const reviewCount = reviews.length;
    const avgRating = reviewCount
      ? Number((reviews.reduce((a, r) => a + r.rating, 0) / reviewCount).toFixed(2))
      : null;
    return Object.assign({}, s, {
      pet: pet ? {
        id: pet.id,
        name: pet.name,
        species: pet.species,
        description: pet.description,
        vacationMode: !!pet.vacationMode,
        vacationUntil: pet.vacationUntil || null
      } : null,
      provider: provider ? { id: provider.id, name: provider.name } : null,
      reviewCount,
      avgRating
    });
  }

  function createService(data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const pet = db.pets.find(p => p.id === Number(data.petId));
      if (!pet) return fail("Pet not found");
      if (pet.userId !== u.id) return fail("You do not own this pet");
      const s = {
        id: nextId(db.services),
        petId: pet.id,
        title: data.title,
        category: data.category,
        description: data.description,
        price: Number(data.price),
        duration: Number(data.duration),
        removed: false
      };
      db.services.push(s);
      saveDb(db);
      return ok(s);
    });
  }

  function updateService(id, data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const s = db.services.find(x => x.id === Number(id));
      if (!s) return fail("Service not found");
      const pet = db.pets.find(p => p.id === s.petId);
      if (!pet || pet.userId !== u.id) return fail("Not authorized");
      Object.assign(s, {
        title: data.title, category: data.category, description: data.description,
        price: Number(data.price), duration: Number(data.duration)
      });
      saveDb(db);
      return ok(s);
    });
  }

  function deleteService(id) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const s = db.services.find(x => x.id === Number(id));
      if (!s) return fail("Service not found");
      const pet = db.pets.find(p => p.id === s.petId);
      if (!pet || pet.userId !== u.id) return fail("Not authorized");
      s.removed = true;
      saveDb(db);
      return ok({ id: s.id });
    });
  }


  // =========================================================
  // Pets
  // =========================================================

  function listPets() {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      return ok(db.pets.filter(p => p.userId === u.id).map(formatPet));
    });
  }

  function getPet(id) {
    const db = loadDb();
    const p = db.pets.find(x => x.id === Number(id));
    if (!p) return fail("Pet not found");
    return ok(formatPet(p));
  }

  /** Public shape of a pet row, including vacation fields. */
  function formatPet(p) {
    return {
      id: p.id,
      userId: p.userId,
      name: p.name,
      species: p.species,
      description: p.description || "",
      vacationMode: !!p.vacationMode,
      vacationUntil: p.vacationUntil || null
    };
  }

  function createPet(data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      if (!data.name || !data.species) return fail("Name and species are required");
      const v = normalizeVacation(data.vacationMode, data.vacationUntil);
      const p = {
        id: nextId(db.pets),
        userId: u.id,
        name: String(data.name).trim(),
        species: normalizeSpecies(data.species),
        description: (data.description || "").trim(),
        vacationMode: v.vacationMode,
        vacationUntil: v.vacationUntil
      };
      db.pets.push(p);
      saveDb(db);
      return ok(formatPet(p));
    });
  }

  function updatePet(id, data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const p = db.pets.find(x => x.id === Number(id));
      if (!p) return fail("Pet not found");
      if (p.userId !== u.id) return fail("Not authorized");
      const v = normalizeVacation(data.vacationMode, data.vacationUntil);
      Object.assign(p, {
        name: String(data.name).trim(),
        species: normalizeSpecies(data.species),
        description: (data.description || "").trim(),
        vacationMode: v.vacationMode,
        vacationUntil: v.vacationUntil
      });
      saveDb(db);
      return ok(formatPet(p));
    });
  }

  function deletePet(id) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const idx = db.pets.findIndex(x => x.id === Number(id));
      if (idx < 0) return fail("Pet not found");
      if (db.pets[idx].userId !== u.id) return fail("Not authorized");
      // Soft-remove services that belonged to this pet so the audit
      // trail (removed=true) survives the cascade.
      db.services.filter(s => s.petId === Number(id)).forEach(s => s.removed = true);
      db.pets.splice(idx, 1);
      saveDb(db);
      return ok({ id: Number(id) });
    });
  }


  // =========================================================
  // Availability
  // =========================================================

  function listAvailability(serviceId) {
    const db = loadDb();
    return ok(db.availability.filter(a => a.serviceId === Number(serviceId)));
  }

  function createAvailability(serviceId, data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const s = db.services.find(x => x.id === Number(serviceId));
      if (!s) return fail("Service not found");
      const pet = db.pets.find(p => p.id === s.petId);
      if (!pet || pet.userId !== u.id) return fail("Not authorized");
      if (!data.dayOfWeek || !data.startTime || !data.endTime) return fail("All fields required");
      if (data.endTime <= data.startTime) return fail("End time must be after start time");
      const slot = {
        id: nextId(db.availability),
        serviceId: Number(serviceId),
        dayOfWeek: data.dayOfWeek,
        startTime: data.startTime,
        endTime: data.endTime
      };
      db.availability.push(slot);
      saveDb(db);
      return ok(slot);
    });
  }

  function deleteAvailability(slotId) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const idx = db.availability.findIndex(a => a.id === Number(slotId));
      if (idx < 0) return fail("Slot not found");
      const slot = db.availability[idx];
      const svc = db.services.find(s => s.id === slot.serviceId);
      const pet = svc && db.pets.find(p => p.id === svc.petId);
      if (!pet || pet.userId !== u.id) return fail("Not authorized");
      db.availability.splice(idx, 1);
      saveDb(db);
      return ok({ id: Number(slotId) });
    });
  }


  // =========================================================
  // Bookings
  // =========================================================

  function createBooking(data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const svc = db.services.find(s => s.id === Number(data.serviceId) && !s.removed);
      if (!svc) return fail("Service not found");
      if (!data.date || !data.startTime) return fail("Date and time are required");

      // Vacation gate — pet on vacation can't accept bookings until
      // the vacation date passes. String comparison works because
      // dates are zero-padded ISO format (YYYY-MM-DD).
      const pet = db.pets.find(p => p.id === svc.petId);
      if (pet && pet.vacationMode && pet.vacationUntil && data.date <= pet.vacationUntil) {
        return fail(`This pet is on vacation until ${pet.vacationUntil}`);
      }

      // Validate against availability windows.
      const day = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(data.date + "T00:00:00").getDay()];
      const slots = db.availability.filter(a => a.serviceId === svc.id && a.dayOfWeek === day);
      const withinSlot = slots.some(s => data.startTime >= s.startTime && data.startTime < s.endTime);
      if (!withinSlot) return fail("Selected time is not within the service's availability");

      const booking = {
        id: nextId(db.bookings),
        serviceId: svc.id,
        customerId: u.id,
        date: data.date,
        startTime: data.startTime,
        status: "pending"
      };
      db.bookings.push(booking);
      saveDb(db);
      return ok(booking);
    });
  }

  function listCustomerBookings() {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const list = db.bookings
        .filter(b => b.customerId === u.id)
        .map(b => enrichBooking(db, b));
      return ok(list);
    });
  }

  function listProviderBookings() {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const myPetIds = db.pets.filter(p => p.userId === u.id).map(p => p.id);
      const mySvcIds = db.services.filter(s => myPetIds.includes(s.petId)).map(s => s.id);
      const list = db.bookings
        .filter(b => mySvcIds.includes(b.serviceId))
        .map(b => enrichBooking(db, b));
      return ok(list);
    });
  }

  /** Decorate a booking with nested service, pet, and customer. */
  function enrichBooking(db, b) {
    const svc = db.services.find(s => s.id === b.serviceId);
    const customer = db.users.find(u => u.id === b.customerId);
    const pet = svc && db.pets.find(p => p.id === svc.petId);
    return Object.assign({}, b, {
      service: svc ? { id: svc.id, title: svc.title, category: svc.category, price: svc.price, duration: svc.duration } : null,
      pet: pet ? { id: pet.id, name: pet.name, species: pet.species } : null,
      customer: customer ? { id: customer.id, name: customer.name } : null
    });
  }

  /**
   * Common transition helper. `actorCheck` is a predicate that
   * decides whether the current user can drive this transition
   * (e.g., only the customer can cancel; only the provider can
   * accept/decline/complete).
   */
  function updateBookingStatus(bookingId, status, actorCheck) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const b = db.bookings.find(x => x.id === Number(bookingId));
      if (!b) return fail("Booking not found");
      if (!actorCheck(db, u, b)) return fail("Not authorized");
      b.status = status;
      saveDb(db);
      return ok(b);
    });
  }

  function isOwnerOfBookingService(db, u, b) {
    const svc = db.services.find(s => s.id === b.serviceId);
    const pet = svc && db.pets.find(p => p.id === svc.petId);
    return !!(pet && pet.userId === u.id);
  }
  function isBookingCustomer(db, u, b) { return b.customerId === u.id; }

  function acceptBooking(id)   { return updateBookingStatus(id, "accepted",  isOwnerOfBookingService); }
  function declineBooking(id)  { return updateBookingStatus(id, "declined",  isOwnerOfBookingService); }
  function completeBooking(id) { return updateBookingStatus(id, "completed", isOwnerOfBookingService); }
  function cancelBooking(id)   { return updateBookingStatus(id, "cancelled", isBookingCustomer); }


  // =========================================================
  // Reviews
  // =========================================================

  function listReviews(serviceId) {
    const db = loadDb();
    const bookingIds = db.bookings.filter(b => b.serviceId === Number(serviceId)).map(b => b.id);
    const list = db.reviews.filter(r => bookingIds.includes(r.bookingId));
    return ok(list);
  }

  function createReview(data) {
    return guarded(() => {
      const db = loadDb();
      const u = requireUser();
      const b = db.bookings.find(x => x.id === Number(data.bookingId));
      if (!b) return fail("Booking not found");
      if (b.customerId !== u.id) return fail("Only the customer can leave a review");
      if (b.status !== "completed") return fail("Reviews are only allowed for completed bookings");
      if (db.reviews.some(r => r.bookingId === b.id)) return fail("This booking has already been reviewed");
      if (!data.rating || data.rating < 1 || data.rating > 5) return fail("Rating must be 1-5");
      const r = {
        id: nextId(db.reviews),
        bookingId: b.id,
        rating: Number(data.rating),
        comment: data.comment || "",
        createdAt: nowIso()
      };
      db.reviews.push(r);
      saveDb(db);
      return ok(r);
    });
  }


  // =========================================================
  // Admin
  // =========================================================

  function adminListServices() {
    return guarded(() => {
      requireAdmin();
      const db = loadDb();
      return ok(db.services.map(s => enrichService(db, s)));
    });
  }

  function adminListUsers() {
    return guarded(() => {
      requireAdmin();
      const db = loadDb();
      return ok(db.users.map(publicUser));
    });
  }

  function adminRemoveService(id) {
    return guarded(() => {
      requireAdmin();
      const db = loadDb();
      const s = db.services.find(x => x.id === Number(id));
      if (!s) return fail("Service not found");
      s.removed = true;
      saveDb(db);
      return ok({ id: s.id });
    });
  }

  function adminSuspendUser(id) {
    return guarded(() => {
      requireAdmin();
      const db = loadDb();
      const u = db.users.find(x => x.id === Number(id));
      if (!u) return fail("User not found");
      u.suspended = true;
      saveDb(db);
      return ok(publicUser(u));
    });
  }

  function adminUnsuspendUser(id) {
    return guarded(() => {
      requireAdmin();
      const db = loadDb();
      const u = db.users.find(x => x.id === Number(id));
      if (!u) return fail("User not found");
      u.suspended = false;
      saveDb(db);
      return ok(publicUser(u));
    });
  }


  // =========================================================
  // Export
  // =========================================================

  window.FurHireMockAPI = {
    // auth
    getCurrentUser, updateProfile,
    // providers
    getProvider,
    // services
    listServices, getService, createService, updateService, deleteService,
    // pets
    listPets, getPet, createPet, updatePet, deletePet,
    // availability
    listAvailability, createAvailability, deleteAvailability,
    // bookings
    createBooking, listCustomerBookings, listProviderBookings,
    acceptBooking, declineBooking, completeBooking, cancelBooking,
    // reviews
    listReviews, createReview,
    // admin
    adminListServices, adminListUsers, adminRemoveService,
    adminSuspendUser, adminUnsuspendUser,
    // dev helpers (mock-only — not part of the backend contract)
    __resetDb: resetDb
  };
})();

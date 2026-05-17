// =========================================================
// FurHire — Service (offering) model
// ---------------------------------------------------------
// A service is "this pet does X for money." Every read returns
// an enriched object with the pet, provider, review count, and
// average rating already joined in — saves the frontend three
// follow-up calls per card.
//
// Soft-delete via `removed = 1`. Public listings filter to
// removed=0; admin views see everything.
//
// Module shape: a single plain object exported as the model.
// =========================================================

const db = require('./db');
const { LIMITS, validateString, validatePositiveNumber } = require('./_validation');


// ---------------------------------------------------------
// Shared SQL fragments
// ---------------------------------------------------------
// The four read-paths (getJoinedById, getAllVisible,
// getAllForAdmin, the post-create refresh) all need the same
// service + pet + provider join with review aggregates. Pulling
// them into module constants kills the duplication that earlier
// audits flagged: a column added in one place no longer drifts
// in three others.
// ---------------------------------------------------------

/** SELECT clause shared by every "joined" service read. */
const JOINED_SELECT = `
  SELECT
    s.id,
    s.pet_id,
    s.title,
    s.category,
    s.description,
    s.price,
    s.duration,
    s.removed,
    p.name           AS pet_name,
    p.species        AS pet_species,
    p.description    AS pet_description,
    p.vacation_mode  AS pet_vacation_mode,
    p.vacation_until AS pet_vacation_until,
    u.id             AS provider_id,
    u.name           AS provider_name,
    COUNT(r.id)      AS review_count,
    AVG(r.rating)    AS avg_rating
  FROM service_offerings s
  LEFT JOIN pets             p ON p.id = s.pet_id
  LEFT JOIN users            u ON u.id = p.user_id
  LEFT JOIN booking_requests b ON b.service_id = s.id
  LEFT JOIN reviews          r ON r.booking_id = b.id
`;

/** GROUP BY clause for the joined select (every non-aggregate column). */
const JOINED_GROUP_BY = `
  GROUP BY
    s.id, s.pet_id, s.title, s.category, s.description,
    s.price, s.duration, s.removed,
    p.name, p.species, p.description, p.vacation_mode, p.vacation_until,
    u.id, u.name
`;


const serviceModel = {

  /**
   * Title-case a free-form category string (same logic as
   * petModel#normalizeSpecies). Keeps the home-page category
   * filter from showing "Walking" and "walking" as separate
   * options.
   *
   * @param {unknown} category
   * @returns {string}
   */
  normalizeCategory(category) {
    return String(category || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  },

  /**
   * Convert an enriched joined row into the public service shape
   * (camelCase + nested pet/provider + numeric coercions for
   * review aggregates).
   *
   * @param {object|null} row — row from a JOINED_SELECT query
   * @returns {object|null}
   */
  rowToService(row) {
    if (!row) return null;
    return {
      id: row.id,
      petId: row.pet_id,
      title: row.title,
      category: row.category,
      description: row.description,
      price: row.price,
      duration: row.duration,
      removed: !!row.removed,
      pet: row.pet_id ? {
        id: row.pet_id,
        name: row.pet_name,
        species: row.pet_species,
        description: row.pet_description || '',
        vacationMode: !!row.pet_vacation_mode,
        vacationUntil: row.pet_vacation_until || null
      } : null,
      provider: row.provider_id ? {
        id: row.provider_id,
        name: row.provider_name
      } : null,
      reviewCount: Number(row.review_count || 0),
      avgRating: row.avg_rating == null ? null : Number(row.avg_rating)
    };
  },

  /**
   * Fetch the raw service_offerings row (no joins). Used for
   * ownership checks where we don't need the enriched payload.
   *
   * @param {number} id
   * @param {(err: Error|null, row: object|undefined) => void} callback
   */
  getRawById(id, callback) {
    db.get(
      `SELECT * FROM service_offerings WHERE id = ?`,
      [id],
      callback
    );
  },

  /**
   * Resolve a service to the user id of the pet's owner. Used
   * by route ownership guards. Returns null when the service
   * doesn't exist or its pet was deleted.
   *
   * @param {number} serviceId
   * @param {(err: Error|null, ownerId: number|null) => void} callback
   */
  getOwnerId(serviceId, callback) {
    db.get(
      `SELECT p.user_id AS owner_id
         FROM service_offerings s
         JOIN pets p ON p.id = s.pet_id
        WHERE s.id = ?`,
      [serviceId],
      (err, row) => {
        if (err) return callback(err);
        callback(null, row ? row.owner_id : null);
      }
    );
  },

  /**
   * Fetch a single enriched service by id. When `includeRemoved`
   * is false, soft-removed services resolve to null (so public
   * routes treat them as "not found"). Admin paths pass true.
   *
   * @param {number}  id
   * @param {boolean} includeRemoved
   * @param {(err: Error|null, service: object|null) => void} callback
   */
  getJoinedById(id, includeRemoved, callback) {
    db.get(
      `${JOINED_SELECT} WHERE s.id = ? ${JOINED_GROUP_BY}`,
      [id],
      (err, row) => {
        if (err) return callback(err);
        if (!row) return callback(null, null);
        if (!includeRemoved && row.removed) return callback(null, null);
        callback(null, this.rowToService(row));
      }
    );
  },

  /**
   * Convenience wrapper around getJoinedById for the public
   * (non-admin) read path. Soft-removed services resolve to null.
   *
   * @param {number} id
   * @param {(err: Error|null, service: object|null) => void} callback
   */
  getByIdVisible(id, callback) {
    this.getJoinedById(id, false, callback);
  },

  /**
   * List every active (removed=0) service, optionally filtered
   * by a free-text query that matches title / category /
   * description. Used by the marketplace home page.
   *
   * Pagination opt-in via `{ limit, offset }` in the second arg.
   *
   * @param {string} q — search term (empty string disables filtering)
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, services: object[]) => void} [callback]
   */
  getAllVisible(q, opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    opts = opts || {};

    let sql = `${JOINED_SELECT} WHERE s.removed = 0`;
    const params = [];

    if (q && q.trim() !== '') {
      sql += `
        AND (
          LOWER(s.title)       LIKE ?
          OR LOWER(s.category) LIKE ?
          OR LOWER(s.description) LIKE ?
        )
      `;
      const pattern = `%${q.trim().toLowerCase()}%`;
      params.push(pattern, pattern, pattern);
    }

    sql += ` ${JOINED_GROUP_BY} ORDER BY s.id`;
    if (Number.isInteger(opts.limit) && opts.limit > 0) {
      sql += ` LIMIT ?`;
      params.push(opts.limit);
      if (Number.isInteger(opts.offset) && opts.offset >= 0) {
        sql += ` OFFSET ?`;
        params.push(opts.offset);
      }
    }

    db.all(sql, params, (err, rows) => {
      if (err) return callback(err);
      callback(null, rows.map(row => this.rowToService(row)));
    });
  },

  /**
   * Admin-only: list every service including soft-removed ones,
   * ordered by id. Same enriched shape as getAllVisible.
   *
   * Pagination opt-in via `{ limit, offset }`.
   *
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, services: object[]) => void} [callback]
   */
  getAllForAdmin(opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    opts = opts || {};
    let sql = `${JOINED_SELECT} ${JOINED_GROUP_BY} ORDER BY s.id`;
    const params = [];
    if (Number.isInteger(opts.limit) && opts.limit > 0) {
      sql += ` LIMIT ?`;
      params.push(opts.limit);
      if (Number.isInteger(opts.offset) && opts.offset >= 0) {
        sql += ` OFFSET ?`;
        params.push(opts.offset);
      }
    }
    db.all(sql, params, (err, rows) => {
      if (err) return callback(err);
      callback(null, rows.map(row => this.rowToService(row)));
    });
  },

  /**
   * Insert a new service owned by the given pet. Validates all
   * text fields + numeric positivity, normalizes the category,
   * and returns the enriched joined row via getJoinedById so
   * the API response uses the same formatter as every read
   * path.
   *
   * @param {number} petId
   * @param {string} title
   * @param {string} category
   * @param {string} description
   * @param {number} price
   * @param {number} duration — minutes
   * @param {(err: Error|null, service: object|null) => void} callback
   */
  create(petId, title, category, description, price, duration, callback) {
    const e1 = validateString(title, 'Title', LIMITS.SERVICE_TITLE);             if (e1) return callback(e1);
    const e2 = validateString(category, 'Category', LIMITS.SERVICE_CATEGORY);    if (e2) return callback(e2);
    const e3 = validateString(description, 'Description', LIMITS.SERVICE_DESCRIPTION); if (e3) return callback(e3);
    const e4 = validatePositiveNumber(price, 'Price');                           if (e4) return callback(e4);
    const e5 = validatePositiveNumber(duration, 'Duration');                     if (e5) return callback(e5);

    const cleanCategory = this.normalizeCategory(category);
    const self = this;
    db.run(
      `INSERT INTO service_offerings
         (pet_id, title, category, description, price, duration, removed)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
      [petId, title.trim(), cleanCategory, description.trim(), price, duration],
      function (err) {
        if (err) return callback(err);
        self.getJoinedById(this.lastID, true, callback);
      }
    );
  },

  /**
   * Update title/category/description/price/duration. pet_id is
   * intentionally NOT updatable — moving a service to a different
   * pet would orphan its bookings + reviews from the original
   * provider's audit trail.
   *
   * @param {number} id
   * @param {string} title
   * @param {string} category
   * @param {string} description
   * @param {number} price
   * @param {number} duration
   * @param {(err: Error|null, service: object|null) => void} callback
   */
  update(id, title, category, description, price, duration, callback) {
    const e1 = validateString(title, 'Title', LIMITS.SERVICE_TITLE);             if (e1) return callback(e1);
    const e2 = validateString(category, 'Category', LIMITS.SERVICE_CATEGORY);    if (e2) return callback(e2);
    const e3 = validateString(description, 'Description', LIMITS.SERVICE_DESCRIPTION); if (e3) return callback(e3);
    const e4 = validatePositiveNumber(price, 'Price');                           if (e4) return callback(e4);
    const e5 = validatePositiveNumber(duration, 'Duration');                     if (e5) return callback(e5);

    const cleanCategory = this.normalizeCategory(category);
    db.run(
      `UPDATE service_offerings
          SET title = ?, category = ?, description = ?, price = ?, duration = ?
        WHERE id = ?`,
      [title.trim(), cleanCategory, description.trim(), price, duration, id],
      (err) => {
        if (err) return callback(err);
        this.getJoinedById(id, true, callback);
      }
    );
  },

  /**
   * Soft-remove a service (sets removed=1). The row stays in
   * the table so historical bookings/reviews still resolve;
   * public listings filter it out via getAllVisible.
   *
   * Returns the affected id on success so call sites can
   * confirm what was removed. Mirrors the `{ id }` return shape
   * used by Pet.delete + Availability.delete.
   *
   * @param {number} id
   * @param {(err: Error|null, result: {id: number}|null) => void} callback
   */
  softDelete(id, callback) {
    db.run(
      `UPDATE service_offerings SET removed = 1 WHERE id = ?`,
      [id],
      (err) => {
        if (err) return callback(err);
        callback(null, { id });
      }
    );
  }
};


module.exports = serviceModel;

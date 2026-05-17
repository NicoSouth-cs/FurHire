// =========================================================
// FurHire — Booking model
// ---------------------------------------------------------
// One row per booking attempt. Inserts always start as
// 'pending' (the validate_booking_request_insert trigger
// enforces this); status transitions afterward go through
// the validate_booking_status_update trigger which gates the
// state machine (pending → accepted/declined/cancelled,
// accepted → completed/cancelled).
//
// The "active slot uniqueness" partial index in the schema
// (idx_unique_active_booking_slot) blocks two pending or
// accepted bookings from claiming the same time. We translate
// that constraint failure into a friendly error message at
// create() time.
//
// Module shape: a single plain object exported as the model.
// =========================================================

const db = require('./db');
const { validateIsoDate, validateBookingStatus } = require('./_validation');


// ---------------------------------------------------------
// Shared SQL fragments
// ---------------------------------------------------------
// Two flavors of the booking-with-relations join:
//
//   JOINED_SELECT          — LEFT JOINs. Used for customer-side
//                            and single-row reads where the
//                            service/pet might be soft-removed
//                            but we still want the booking row.
//
//   PROVIDER_JOIN_SELECT   — INNER JOINs. Used for the provider
//                            side, which filters by provider id
//                            via pets.user_id. INNER JOIN drops
//                            any rows where the provider chain
//                            doesn't fully resolve (which would
//                            be malformed data anyway).
// ---------------------------------------------------------

const JOINED_SELECT = `
  SELECT
    b.id, b.service_id, b.customer_id,
    b.date, b.start_time, b.end_time, b.status, b.created_at,
    s.title    AS service_title,
    s.category AS service_category,
    s.price    AS service_price,
    s.duration AS service_duration,
    p.id      AS pet_id,
    p.name    AS pet_name,
    p.species AS pet_species,
    u.name    AS customer_name
  FROM booking_requests b
  LEFT JOIN service_offerings s ON s.id = b.service_id
  LEFT JOIN pets              p ON p.id = s.pet_id
  LEFT JOIN users             u ON u.id = b.customer_id
`;

const PROVIDER_JOIN_SELECT = `
  SELECT
    b.id, b.service_id, b.customer_id,
    b.date, b.start_time, b.end_time, b.status, b.created_at,
    s.title    AS service_title,
    s.category AS service_category,
    s.price    AS service_price,
    s.duration AS service_duration,
    p.id      AS pet_id,
    p.name    AS pet_name,
    p.species AS pet_species,
    u.name    AS customer_name
  FROM booking_requests b
  JOIN service_offerings s ON s.id = b.service_id
  JOIN pets              p ON p.id = s.pet_id
  JOIN users             u ON u.id = b.customer_id
`;


/**
 * Append optional LIMIT/OFFSET clauses + their params. Lets
 * callers opt into pagination without the model having to
 * hand-write the same fragment in three places. Mutates
 * `params` in place and returns the SQL suffix.
 *
 * @param {{limit?: number, offset?: number}} opts
 * @param {Array} params
 * @returns {string} — "" or " LIMIT ? [OFFSET ?]"
 */
function paginationClause(opts, params) {
  if (!opts || !Number.isInteger(opts.limit) || opts.limit <= 0) return '';
  let sql = ' LIMIT ?';
  params.push(opts.limit);
  if (Number.isInteger(opts.offset) && opts.offset >= 0) {
    sql += ' OFFSET ?';
    params.push(opts.offset);
  }
  return sql;
}


const bookingModel = {

  /**
   * Convert a joined booking row into the public API shape
   * (camelCase + nested service/pet/customer objects). Returns
   * null for null input so callers can chain safely.
   *
   * @param {object|null} row — row from a JOINED_SELECT query
   * @returns {object|null}
   */
  rowToBooking(row) {
    if (!row) return null;
    return {
      id: row.id,
      serviceId: row.service_id,
      customerId: row.customer_id,
      date: row.date,
      startTime: row.start_time,
      endTime: row.end_time,
      status: row.status,
      createdAt: row.created_at,
      service: row.service_id ? {
        id: row.service_id,
        title: row.service_title,
        category: row.service_category,
        price: row.service_price,
        duration: row.service_duration
      } : null,
      pet: row.pet_id ? {
        id: row.pet_id,
        name: row.pet_name,
        species: row.pet_species
      } : null,
      customer: row.customer_id ? {
        id: row.customer_id,
        name: row.customer_name
      } : null
    };
  },

  /**
   * Fetch the raw booking_requests row (no joins). Used by
   * route guards that just need to check ownership / status.
   *
   * @param {number} id
   * @param {(err: Error|null, row: object|undefined) => void} callback
   */
  getRawById(id, callback) {
    db.get(
      `SELECT * FROM booking_requests WHERE id = ?`,
      [id],
      callback
    );
  },

  /**
   * Fetch a single booking with service + pet + customer joined
   * in. Returns the enriched API shape via rowToBooking.
   *
   * @param {number} id
   * @param {(err: Error|null, booking: object|null) => void} callback
   */
  getJoinedById(id, callback) {
    db.get(
      `${JOINED_SELECT} WHERE b.id = ?`,
      [id],
      (err, row) => {
        if (err) return callback(err);
        callback(null, this.rowToBooking(row));
      }
    );
  },

  /**
   * Insert a new pending booking. Validates the date is a real
   * ISO calendar date and that endTime > startTime up front so
   * the user gets a friendly model-layer error rather than a
   * raw trigger ABORT.
   *
   * If the slot is already claimed by another active booking,
   * the partial unique index `idx_unique_active_booking_slot`
   * fires a UNIQUE constraint failure — we catch that specific
   * case and surface a friendly message.
   *
   * @param {number} serviceId
   * @param {number} customerId
   * @param {string} date       — "YYYY-MM-DD"
   * @param {string} startTime  — "HH:MM"
   * @param {string} endTime    — "HH:MM"
   * @param {(err: Error|null, booking: object|null) => void} callback
   */
  create(serviceId, customerId, date, startTime, endTime, callback) {
    const dateErr = validateIsoDate(date, 'Date', true);
    if (dateErr) return callback(dateErr);
    if (!startTime || !endTime || endTime <= startTime) {
      return callback(new Error('End time must be after start time'));
    }

    // Explicit ISO-Z timestamp (rather than letting the schema's
    // `datetime('now')` default fire) so every booking row uses
    // the format the seed uses. SQLite's default produces
    // "YYYY-MM-DD HH:MM:SS" without the T or Z, which JS's Date
    // would parse as local time — causing subtle off-by-tz bugs
    // when the frontend renders createdAt.
    const createdAt = new Date().toISOString();
    const self = this;
    db.run(
      `INSERT INTO booking_requests
         (service_id, customer_id, date, start_time, end_time, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      [serviceId, customerId, date, startTime, endTime, createdAt],
      function (err) {
        if (err) {
          if (
            err.message &&
            (err.message.includes('idx_unique_active_booking_slot') ||
             err.message.includes('UNIQUE constraint failed'))
          ) {
            return callback(new Error('This time slot is already booked.'));
          }
          return callback(err);
        }
        self.getJoinedById(this.lastID, callback);
      }
    );
  },

  /**
   * Every booking the given user placed as a customer, newest
   * first. Powers the My Bookings page.
   *
   * Pagination opt-in via `{ limit, offset }` in the second arg.
   *
   * @param {number} customerId
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, bookings: object[]) => void} [callback]
   */
  getByCustomerId(customerId, opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    const params = [customerId];
    const sql =
      `${JOINED_SELECT}
        WHERE b.customer_id = ?
     ORDER BY b.date DESC, b.start_time DESC, b.id DESC` +
      paginationClause(opts, params);
    db.all(sql, params, (err, rows) => {
      if (err) return callback(err);
      callback(null, rows.map(row => this.rowToBooking(row)));
    });
  },

  /**
   * Every booking targeting a service whose pet belongs to the
   * given provider, newest first. Powers the Provider Requests
   * page. Uses INNER joins (PROVIDER_JOIN_SELECT) because we only
   * want rows where the provider relationship resolves all the
   * way up — orphaned bookings without a pet/service shouldn't
   * surface here.
   *
   * Pagination opt-in via `{ limit, offset }` in the second arg.
   *
   * @param {number} providerId
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, bookings: object[]) => void} [callback]
   */
  getByProviderId(providerId, opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    const params = [providerId];
    const sql =
      `${PROVIDER_JOIN_SELECT}
        WHERE p.user_id = ?
     ORDER BY b.date DESC, b.start_time DESC, b.id DESC` +
      paginationClause(opts, params);
    db.all(sql, params, (err, rows) => {
      if (err) return callback(err);
      callback(null, rows.map(row => this.rowToBooking(row)));
    });
  },

  /**
   * Move a booking to a new status. Pre-validates that `status`
   * is one of the four legal transition targets so a typo
   * surfaces as a friendly model error instead of a SQLite
   * trigger ABORT. The trigger still enforces *which* target
   * is legal from the current state.
   *
   * @param {number} id
   * @param {string} status — 'accepted' | 'declined' | 'completed' | 'cancelled'
   * @param {(err: Error|null, booking: object|null) => void} callback
   */
  updateStatus(id, status, callback) {
    const statusErr = validateBookingStatus(status);
    if (statusErr) return callback(statusErr);

    db.run(
      `UPDATE booking_requests SET status = ? WHERE id = ?`,
      [status, id],
      (err) => {
        if (err) return callback(err);
        this.getJoinedById(id, callback);
      }
    );
  }
};


module.exports = bookingModel;

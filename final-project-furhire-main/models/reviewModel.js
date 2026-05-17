// =========================================================
// FurHire — Review model
// ---------------------------------------------------------
// One review per booking, enforced by UNIQUE(booking_id) on
// the table plus the validate_review_insert trigger which
// requires the parent booking to be in 'completed' state.
//
// Module shape: a single plain object exported as the model.
// =========================================================

const db = require('./db');
const { LIMITS, validateString, validateIntegerInRange } = require('./_validation');


const reviewModel = {

  /**
   * Convert a raw SQLite row into the public API shape.
   * Returns null for null input so callers can chain safely.
   *
   * @param {object|null} row
   * @returns {object|null}
   */
  rowToReview(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookingId: row.booking_id,
      rating: row.rating,
      comment: row.comment || '',
      createdAt: row.created_at
    };
  },

  /**
   * Fetch the review attached to a given booking, if any.
   * UNIQUE(booking_id) means there's at most one.
   *
   * @param {number} bookingId
   * @param {(err: Error|null, review: object|null) => void} callback
   */
  getByBookingId(bookingId, callback) {
    db.get(
      `SELECT * FROM reviews WHERE booking_id = ?`,
      [bookingId],
      (err, row) => {
        if (err) return callback(err);
        callback(null, this.rowToReview(row));
      }
    );
  },

  /**
   * Every review for a service, joined through booking_requests.
   * Ordered newest first so the service detail page shows recent
   * feedback at the top.
   *
   * Pagination opt-in via `{ limit, offset }` in the second arg.
   * The service-detail page already only shows the first 3
   * inline (and links to a "see all" page for the rest), so
   * this is forward-looking for when the list is huge.
   *
   * @param {number} serviceId
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, reviews: object[]) => void} [callback]
   */
  getByServiceId(serviceId, opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    opts = opts || {};
    let sql =
      `SELECT r.*
         FROM reviews r
         JOIN booking_requests b ON b.id = r.booking_id
        WHERE b.service_id = ?
     ORDER BY r.id DESC`;
    const params = [serviceId];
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
      callback(null, rows.map(row => this.rowToReview(row)));
    });
  },

  /**
   * Insert a new review. Validates rating ∈ 1..5 and comment
   * length up front so users get clean error messages instead
   * of raw SQLite CHECK / trigger failures.
   *
   * Other constraints — "booking must be completed" and "one
   * review per booking" — are enforced by the schema's trigger
   * and UNIQUE constraint respectively, and bubble up as raw
   * errors. The route handler catches those for the final
   * customer-facing message.
   *
   * @param {number} bookingId
   * @param {number} rating  — 1..5
   * @param {string} comment
   * @param {(err: Error|null, review: object|null) => void} callback
   */
  create(bookingId, rating, comment, callback) {
    const ratingErr = validateIntegerInRange(rating, 'Rating', 1, 5);
    if (ratingErr) return callback(ratingErr);
    const commentErr = validateString(comment, 'Comment', LIMITS.REVIEW_COMMENT);
    if (commentErr) return callback(commentErr);

    // Explicit ISO-Z timestamp (rather than letting the schema's
    // `datetime('now')` default fire) so every review row uses
    // the same format the seed uses. SQLite's default produces
    // "YYYY-MM-DD HH:MM:SS" without the T or Z, which JS's Date
    // would parse as local time instead of UTC — leading to
    // subtle off-by-tz bugs on the frontend.
    const createdAt = new Date().toISOString();
    const self = this;
    db.run(
      `INSERT INTO reviews (booking_id, rating, comment, created_at)
       VALUES (?, ?, ?, ?)`,
      [bookingId, Number(rating), comment.trim(), createdAt],
      function (err) {
        if (err) return callback(err);
        // Refresh through the canonical formatter to keep the
        // create response shape identical to read paths.
        db.get(
          `SELECT * FROM reviews WHERE id = ?`,
          [this.lastID],
          (getErr, row) => {
            if (getErr) return callback(getErr);
            callback(null, self.rowToReview(row));
          }
        );
      }
    );
  }
};


module.exports = reviewModel;

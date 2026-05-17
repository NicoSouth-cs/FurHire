// =========================================================
// FurHire — Availability model
// ---------------------------------------------------------
// Weekly recurring time windows when a service is bookable.
// One row = one (day_of_week, start_time, end_time) for a
// specific service. The booking_requests insert trigger checks
// new bookings against these rows.
//
// Module shape: a single plain object exported as the model.
// =========================================================

const db = require('./db');


const availabilityModel = {

  /**
   * Convert a raw SQLite row into the public API shape.
   * Returns null for null input so callers can chain safely.
   *
   * @param {object|null} row
   * @returns {object|null}
   */
  rowToSlot(row) {
    if (!row) return null;
    return {
      id: row.id,
      serviceId: row.service_id,
      dayOfWeek: row.day_of_week,
      startTime: row.start_time,
      endTime: row.end_time
    };
  },

  /**
   * Fetch a single slot by primary key.
   *
   * @param {number} id
   * @param {(err: Error|null, slot: object|null) => void} callback
   */
  getById(id, callback) {
    db.get(
      `SELECT * FROM availability_slots WHERE id = ?`,
      [id],
      (err, row) => {
        if (err) return callback(err);
        callback(null, this.rowToSlot(row));
      }
    );
  },

  /**
   * Every slot for a service, ordered by id (insertion order)
   * so the provider's UI is stable across reloads.
   *
   * Pagination opt-in via `{ limit, offset }` in the second arg.
   *
   * @param {number} serviceId
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, slots: object[]) => void} [callback]
   */
  getByServiceId(serviceId, opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    opts = opts || {};
    let sql = `SELECT * FROM availability_slots WHERE service_id = ? ORDER BY id`;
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
      callback(null, rows.map(row => this.rowToSlot(row)));
    });
  },

  /**
   * Insert a new slot. Schema-level CHECK constraints enforce
   * day_of_week ∈ {Mon..Sun} and end_time > start_time, so a
   * malformed payload fails at the DB level rather than
   * polluting the table.
   *
   * @param {number} serviceId
   * @param {string} dayOfWeek
   * @param {string} startTime
   * @param {string} endTime
   * @param {(err: Error|null, slot: object|null) => void} callback
   */
  create(serviceId, dayOfWeek, startTime, endTime, callback) {
    const self = this;
    db.run(
      `INSERT INTO availability_slots (service_id, day_of_week, start_time, end_time)
       VALUES (?, ?, ?, ?)`,
      [serviceId, dayOfWeek, startTime, endTime],
      function (err) {
        if (err) return callback(err);
        self.getById(this.lastID, callback);
      }
    );
  },

  /**
   * Hard-delete a slot. The cascade on availability_slots is a
   * one-way street — there's no soft-remove because past
   * bookings are validated at insert time only, so removing a
   * slot can't retroactively invalidate a booking.
   *
   * Returns the deleted id on success so call sites can confirm
   * what was removed. Mirrors the `{ id }` return shape used by
   * Pet.delete + Service.softDelete.
   *
   * @param {number} id
   * @param {(err: Error|null, result: {id: number}|null) => void} callback
   */
  delete(id, callback) {
    db.run(
      `DELETE FROM availability_slots WHERE id = ?`,
      [id],
      (err) => {
        if (err) return callback(err);
        callback(null, { id });
      }
    );
  },

  /**
   * Map a "YYYY-MM-DD" string to its 3-letter day abbreviation
   * (Sun..Sat) matching availability_slots.day_of_week. Used
   * by isTimeAvailable below; also handy for client-side
   * pre-checks. Returns null for unparseable input.
   *
   * Timezone semantics:
   *   - We append `T00:00:00` (NO `Z`) to anchor parsing at the
   *     server's local midnight on the chosen date. `getDay()`
   *     then returns the local day-of-week, which is what users
   *     mean when they pick "Tuesday May 12" on the UI.
   *   - The schema's validate_booking_request_insert trigger
   *     uses `strftime('%w', NEW.date)` which interprets a bare
   *     YYYY-MM-DD as UTC. Because we're working with the
   *     calendar date (not a timestamp), the day-of-week of
   *     midnight-local and midnight-UTC for the SAME date
   *     string is always identical — so this function and the
   *     trigger always agree.
   *   - The vacation banner check in service-detail.js uses
   *     UTC instead, because it compares against the backend's
   *     UTC-formatted "today" string. Different concern,
   *     different choice — both correct in context.
   *
   * @param {string} dateString — ISO date "YYYY-MM-DD"
   * @returns {string|null}
   */
  getDayOfWeek(dateString) {
    const date = new Date(`${dateString}T00:00:00`);
    if (isNaN(date.getTime())) return null;
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
  },

  /**
   * Test whether a candidate booking lands inside any
   * availability window for its service. Pure SELECT — does
   * NOT check for conflicting existing bookings; that's the
   * job of the unique index on booking_requests + the booking
   * model's create() error handler.
   *
   * @param {number} serviceId
   * @param {string} date      — "YYYY-MM-DD"
   * @param {string} startTime — "HH:MM"
   * @param {string} endTime   — "HH:MM"
   * @param {(err: Error|null, available: boolean) => void} callback
   */
  isTimeAvailable(serviceId, date, startTime, endTime, callback) {
    const dayOfWeek = this.getDayOfWeek(date);
    if (!dayOfWeek) return callback(null, false);

    db.get(
      `SELECT 1
         FROM availability_slots
        WHERE service_id  = ?
          AND day_of_week = ?
          AND ?           >= start_time
          AND ?           <= end_time`,
      [serviceId, dayOfWeek, startTime, endTime],
      (err, row) => {
        if (err) return callback(err);
        callback(null, !!row);
      }
    );
  }
};


module.exports = availabilityModel;

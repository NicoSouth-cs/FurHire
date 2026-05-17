// =========================================================
// FurHire — User model
// ---------------------------------------------------------
// Handles user lookup, Google-account upsert logic, admin
// suspension, and profile updates. Google OAuth is the sole
// authentication path, so every row has a non-null google_id.
//
// Emails are normalized to lowercase on every write so the
// UNIQUE(email) constraint catches duplicates regardless of
// casing the user (or Google) supplied. Reads still tolerate
// mixed-case input via LOWER() comparison.
//
// Module shape: a single plain object exported as the model.
// (Earlier versions wrapped these methods in a class that was
// instantiated exactly once — the class added no behavior so
// the wrapper has been collapsed for clarity.)
// =========================================================

const db = require('./db');
const { LIMITS, validateString, validateEmail } = require('./_validation');


/**
 * Predicate: does an Error represent a UNIQUE-constraint
 * collision (e.g. two parallel inserts of the same email)?
 * Used to retry the lookup branch in findOrCreateGoogleUser
 * when a race condition wins the insert race.
 *
 * @param {Error} err
 * @returns {boolean}
 */
function isUniqueViolation(err) {
  return !!(err && err.message && err.message.includes('UNIQUE constraint failed'));
}


/**
 * Run a body of work inside a SQLite transaction. Acquires a
 * RESERVED lock immediately so concurrent transactions queue
 * rather than racing to the same rows; commits on success,
 * rolls back on any error from the inner callback.
 *
 * Used by findOrCreateGoogleUser to make the
 * lookup-then-insert atomic — without this, two parallel
 * OAuth callbacks for the same brand-new user could both pass
 * the existence checks and then race the insert. The catch-
 * UNIQUE fallback in createGoogleUser handles that case too,
 * but doing it transactionally is the textbook-correct fix.
 *
 * @param {(done: (err: Error|null, result?: any) => void) => void} work
 * @param {(err: Error|null, result?: any) => void} callback
 */
function withTransaction(work, callback) {
  db.serialize(() => {
    db.run('BEGIN IMMEDIATE', (beginErr) => {
      if (beginErr) return callback(beginErr);
      work((err, result) => {
        if (err) {
          db.run('ROLLBACK', () => callback(err));
          return;
        }
        db.run('COMMIT', (commitErr) => {
          if (commitErr) return callback(commitErr);
          callback(null, result);
        });
      });
    });
  });
}


const userModel = {

  /**
   * Convert a raw SQLite row into the JSON shape the frontend
   * expects (camelCase keys, booleans coerced from 0/1).
   *
   * @param {object|null} row — row from the users table
   * @returns {object|null}
   */
  rowToUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      googleId: row.google_id,
      name: row.name,
      email: row.email,
      suspended: !!row.suspended,
      createdAt: row.created_at,
      isAdmin: !!row.is_admin
    };
  },

  /**
   * Fetch a user by their internal numeric id.
   *
   * @param {number} id
   * @param {(err: Error|null, user: object|null) => void} callback
   */
  getById(id, callback) {
    db.get(
      `SELECT * FROM users WHERE id = ?`,
      [id],
      (err, row) => {
        if (err) return callback(err);
        callback(null, this.rowToUser(row));
      }
    );
  },

  /**
   * Fetch a user by their Google account ID (the OAuth `sub` field).
   *
   * @param {string} googleId
   * @param {(err: Error|null, user: object|null) => void} callback
   */
  getByGoogleId(googleId, callback) {
    db.get(
      `SELECT * FROM users WHERE google_id = ?`,
      [googleId],
      (err, row) => {
        if (err) return callback(err);
        callback(null, this.rowToUser(row));
      }
    );
  },

  /**
   * Fetch a user by email. Comparison is case-insensitive so
   * "alex@…" and "ALEX@…" resolve to the same row even if the
   * stored value isn't lowercased (legacy rows from earlier
   * versions may not be).
   *
   * @param {string} email
   * @param {(err: Error|null, user: object|null) => void} callback
   */
  getByEmail(email, callback) {
    db.get(
      `SELECT * FROM users WHERE LOWER(email) = LOWER(?)`,
      [email],
      (err, row) => {
        if (err) return callback(err);
        callback(null, this.rowToUser(row));
      }
    );
  },

  /**
   * List users, ordered by id ascending. Used by the admin
   * page; not exposed to non-admins.
   *
   * Pagination is opt-in: pass `{ limit, offset }` to slice the
   * result. Omitting the arg returns every row (backward-compat
   * with the existing /api/admin/users route which doesn't
   * paginate yet — adding ?limit & ?offset query params there
   * would be a future routing change).
   *
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, users: object[]) => void} [callback]
   */
  getAll(opts, callback) {
    // Support legacy two-arg-less call: getAll(cb).
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    opts = opts || {};

    let sql = `SELECT * FROM users ORDER BY id`;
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
      callback(null, rows.map(row => this.rowToUser(row)));
    });
  },

  /**
   * Insert a brand-new Google-authenticated user. The caller
   * (findOrCreateGoogleUser) is responsible for first checking
   * that no row with this googleId or email already exists.
   *
   * Validates name + email length and stores the email
   * lowercased so the UNIQUE constraint catches case-only
   * duplicates.
   *
   * @param {string} googleId
   * @param {string} email
   * @param {string} name
   * @param {(err: Error|null, newUserId: number|null) => void} callback
   */
  createGoogleUser(googleId, email, name, callback) {
    const nameErr = validateString(name, 'Name', LIMITS.USER_NAME);
    if (nameErr) return callback(nameErr);
    const lengthErr = validateString(email, 'Email', LIMITS.USER_EMAIL);
    if (lengthErr) return callback(lengthErr);
    const formatErr = validateEmail(email);
    if (formatErr) return callback(formatErr);

    // Explicit ISO-Z timestamp (rather than letting the schema's
    // `datetime('now')` default fire) so every row in this table
    // — seed and live — uses the same format. SQLite's default
    // produces "YYYY-MM-DD HH:MM:SS" (no T, no Z), which the seed
    // doesn't use; mixing the two would cause subtle JS Date
    // parsing differences (UTC vs local) on the frontend.
    const createdAt = new Date().toISOString();
    db.run(
      `INSERT INTO users (google_id, name, email, suspended, created_at, is_admin)
       VALUES (?, ?, ?, 0, ?, 0)`,
      [googleId, name.trim(), email.trim().toLowerCase(), createdAt],
      function (err) {
        if (err) return callback(err);
        callback(null, this.lastID);
      }
    );
  },

  /**
   * Update an existing user's name + email after a successful
   * Google login. Keeps the stored fields in sync with whatever
   * Google currently has — handy when the user changes their
   * Google display name.
   *
   * Returns the joined `{ user, isNewUser: false }` shape that
   * findOrCreateGoogleUser also produces.
   *
   * @param {number} id
   * @param {string} googleId
   * @param {string} email
   * @param {string} name
   * @param {(err: Error|null, result: {user: object, isNewUser: boolean}|null) => void} callback
   */
  syncGoogleUser(id, googleId, email, name, callback) {
    const formatErr = validateEmail(email);
    if (formatErr) return callback(formatErr);

    db.run(
      `UPDATE users
          SET google_id = ?, email = ?, name = ?
        WHERE id = ?`,
      [googleId, email.trim().toLowerCase(), name.trim(), id],
      (err) => {
        if (err) return callback(err);
        this.getById(id, (getErr, user) => {
          if (getErr) return callback(getErr);
          callback(null, { user, isNewUser: false });
        });
      }
    );
  },

  /**
   * Resolve a Google identity to a user row, creating a new
   * row if none exists. Three-step lookup:
   *
   *   1. by google_id — the canonical match
   *   2. by email     — covers the case where a user has a
   *                     legacy account (created via a different
   *                     auth path) but is signing in with Google
   *                     for the first time. We attach their
   *                     googleId to the existing row.
   *   3. fall through to create a brand-new row.
   *
   * Race protection: the entire lookup + insert happens inside a
   * SQLite `BEGIN IMMEDIATE` transaction (see `withTransaction`
   * above) so two concurrent OAuth callbacks can't both pass the
   * existence checks and both attempt to insert. The catch-
   * UNIQUE fallback is kept as a belt-and-suspenders for the
   * rare case where the lock contention itself races at process
   * boot — preserving the friendly error message either way.
   *
   * Always resolves to `{ user, isNewUser }`. The route uses
   * `isNewUser` to decide whether to seed starter pets/services.
   *
   * @param {string} googleId
   * @param {string} email
   * @param {string} name
   * @param {(err: Error|null, result: {user: object, isNewUser: boolean}|null) => void} callback
   */
  findOrCreateGoogleUser(googleId, email, name, callback) {
    const self = this;

    withTransaction((done) => {
      self.getByGoogleId(googleId, (err, userByGoogleId) => {
        if (err) return done(err);
        if (userByGoogleId) {
          return self.syncGoogleUser(userByGoogleId.id, googleId, email, name, done);
        }

        self.getByEmail(email, (emailErr, userByEmail) => {
          if (emailErr) return done(emailErr);
          if (userByEmail) {
            return self.syncGoogleUser(userByEmail.id, googleId, email, name, done);
          }

          self.createGoogleUser(googleId, email, name, (createErr, newUserId) => {
            if (createErr) {
              // If a parallel transaction snuck a row in despite
              // our BEGIN IMMEDIATE (rare but possible at extreme
              // concurrency), re-resolve via email rather than
              // bubble the raw SQLITE_CONSTRAINT.
              if (isUniqueViolation(createErr)) {
                return self.getByEmail(email, (lookupErr, existing) => {
                  if (lookupErr) return done(lookupErr);
                  if (existing) return done(null, { user: existing, isNewUser: false });
                  return done(createErr);
                });
              }
              return done(createErr);
            }
            self.getById(newUserId, (getErr, user) => {
              if (getErr) return done(getErr);
              done(null, { user, isNewUser: true });
            });
          });
        });
      });
    }, callback);
  },

  /**
   * Update the user's display name. Validates length and trims
   * whitespace. Returns the refreshed user object.
   *
   * @param {number} id
   * @param {string} name
   * @param {(err: Error|null, user: object|null) => void} callback
   */
  updateName(id, name, callback) {
    const err = validateString(name, 'Name', LIMITS.USER_NAME);
    if (err) return callback(err);

    db.run(
      `UPDATE users SET name = ? WHERE id = ?`,
      [name.trim(), id],
      (runErr) => {
        if (runErr) return callback(runErr);
        this.getById(id, callback);
      }
    );
  },

  /**
   * Suspend a user account. Suspended users can still complete
   * the OAuth flow but are bounced at /api/* requireAuth.
   *
   * **Admin protection** (asymmetric with unsuspend below): if
   * the target row has `is_admin = 1`, suspend is a silent no-op
   * — admins can't suspend themselves or each other from the
   * admin UI. This is deliberate: it prevents an admin from
   * accidentally locking the system out of all moderators with
   * one mis-click. There's no symmetric block on `unsuspend`
   * because nobody who isn't already an admin can hit that
   * route, and unsuspending a (theoretically suspended) admin
   * to recover access is a feature, not a bug.
   *
   * @param {number} id
   * @param {(err: Error|null, user: object|null) => void} callback
   *        — `user` is null when the id doesn't exist
   */
  suspend(id, callback) {
    db.get(
      `SELECT * FROM users WHERE id = ?`,
      [id],
      (err, row) => {
        if (err) return callback(err);
        if (!row) return callback(null, null);
        if (row.is_admin) return callback(null, this.rowToUser(row));

        db.run(
          `UPDATE users SET suspended = 1 WHERE id = ?`,
          [id],
          (updateErr) => {
            if (updateErr) return callback(updateErr);
            this.getById(id, callback);
          }
        );
      }
    );
  },

  /**
   * Lift a previously-applied suspension. No-op if the user
   * was never suspended; returns the refreshed user either way.
   *
   * Intentionally has no admin-asymmetry guard — see the
   * docstring on `suspend` above for why.
   *
   * @param {number} id
   * @param {(err: Error|null, user: object|null) => void} callback
   */
  unsuspend(id, callback) {
    db.run(
      `UPDATE users SET suspended = 0 WHERE id = ?`,
      [id],
      (err) => {
        if (err) return callback(err);
        this.getById(id, callback);
      }
    );
  }
};


module.exports = userModel;

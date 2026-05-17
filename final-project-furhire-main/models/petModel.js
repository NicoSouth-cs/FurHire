// =========================================================
// FurHire — Pet model
// ---------------------------------------------------------
// One row per pet a user has registered. Each pet hosts zero
// or more service_offerings. The schema's
// soft_remove_services_before_pet_delete trigger handles the
// cascade when a pet is deleted (services are flagged
// removed=1 first, then the pet row is dropped via the
// trigger's BEFORE timing — preserving the audit trail).
//
// Module shape: a single plain object exported as the model.
// =========================================================

const db = require('./db');
const {
  LIMITS,
  validateString,
  validateFutureIsoDate
} = require('./_validation');


const petModel = {

  /**
   * Title-case + collapse whitespace on a species string. So
   * "dog", "DOG", and "  Dog  " all canonicalize to "Dog" —
   * which means the home-page species filter dropdown shows
   * one entry per actual species, not three.
   *
   * @param {unknown} species
   * @returns {string}
   */
  normalizeSpecies(species) {
    return String(species || '')
      .trim()
      .replace(/[\/\\]+$/g, '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  },

  /**
   * Coerce vacation inputs into a clean shape:
   *   - mode false → until forced to null (don't keep stale
   *     dates on a pet that's been brought back)
   *   - mode true  → until is the trimmed string (or null)
   *
   * @param {unknown} vacationMode
   * @param {unknown} vacationUntil
   * @returns {{vacationMode: boolean, vacationUntil: string|null}}
   */
  normalizeVacation(vacationMode, vacationUntil) {
    const mode = !!vacationMode;
    if (!mode) {
      return { vacationMode: false, vacationUntil: null };
    }
    return {
      vacationMode: true,
      vacationUntil: vacationUntil ? String(vacationUntil).trim() : null
    };
  },

  /**
   * Convert a raw SQLite row into the JSON shape the API
   * promises (camelCase keys, booleans coerced from 0/1).
   *
   * @param {object|null} row — row from the pets table
   * @returns {object|null}
   */
  rowToPet(row) {
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      species: row.species,
      description: row.description || '',
      vacationMode: !!row.vacation_mode,
      vacationUntil: row.vacation_until || null
    };
  },

  /**
   * Fetch a pet by primary key.
   *
   * @param {number} id
   * @param {(err: Error|null, pet: object|null) => void} callback
   */
  getById(id, callback) {
    db.get(
      `SELECT * FROM pets WHERE id = ?`,
      [id],
      (err, row) => {
        if (err) return callback(err);
        callback(null, this.rowToPet(row));
      }
    );
  },

  /**
   * List pets owned by a given user, ordered by id ascending
   * (insertion order — keeps the My Pets page stable across
   * reloads).
   *
   * Pagination is opt-in: pass `{ limit, offset }` after the
   * userId to slice. Omit for "all rows" (current routes use
   * this — pets per user are bounded so it's fine).
   *
   * @param {number} userId
   * @param {{limit?: number, offset?: number}|((...a: any[]) => void)} [opts]
   * @param {(err: Error|null, pets: object[]) => void} [callback]
   */
  getByUserId(userId, opts, callback) {
    if (typeof opts === 'function') { callback = opts; opts = {}; }
    opts = opts || {};

    let sql = `SELECT * FROM pets WHERE user_id = ? ORDER BY id`;
    const params = [userId];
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
      callback(null, rows.map(row => this.rowToPet(row)));
    });
  },

  /**
   * Insert a new pet owned by `userId`. Validates name +
   * species + description lengths, the vacation date format,
   * and normalizes the species. Returns the inserted row via
   * getById so the API response uses the same formatter as
   * every read path.
   *
   * @param {number}  userId
   * @param {string}  name
   * @param {string}  species
   * @param {string}  description
   * @param {boolean} vacationMode
   * @param {string|null} vacationUntil — ISO date "YYYY-MM-DD"
   * @param {(err: Error|null, pet: object|null) => void} callback
   */
  create(userId, name, species, description, vacationMode, vacationUntil, callback) {
    const e1 = validateString(name, 'Name', LIMITS.PET_NAME);                          if (e1) return callback(e1);
    const e2 = validateString(species, 'Species', LIMITS.PET_SPECIES);                 if (e2) return callback(e2);
    const e3 = validateString(description, 'Description', LIMITS.PET_DESCRIPTION, false); if (e3) return callback(e3);
    if (vacationMode) {
      const e4 = validateFutureIsoDate(vacationUntil, 'Vacation-until date');
      if (e4) return callback(e4);
    }

    const cleanSpecies = this.normalizeSpecies(species);
    const vacation = this.normalizeVacation(vacationMode, vacationUntil);

    const self = this;
    db.run(
      `INSERT INTO pets (user_id, name, species, description, vacation_mode, vacation_until)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        userId,
        name.trim(),
        cleanSpecies,
        (description || '').trim(),
        vacation.vacationMode ? 1 : 0,
        vacation.vacationUntil
      ],
      function (err) {
        if (err) return callback(err);
        self.getById(this.lastID, callback);
      }
    );
  },

  /**
   * Mutate name/species/description/vacation. Same validation
   * + normalization as create. Returns the refreshed pet.
   *
   * @param {number}  id
   * @param {string}  name
   * @param {string}  species
   * @param {string}  description
   * @param {boolean} vacationMode
   * @param {string|null} vacationUntil
   * @param {(err: Error|null, pet: object|null) => void} callback
   */
  update(id, name, species, description, vacationMode, vacationUntil, callback) {
    const e1 = validateString(name, 'Name', LIMITS.PET_NAME);                          if (e1) return callback(e1);
    const e2 = validateString(species, 'Species', LIMITS.PET_SPECIES);                 if (e2) return callback(e2);
    const e3 = validateString(description, 'Description', LIMITS.PET_DESCRIPTION, false); if (e3) return callback(e3);
    if (vacationMode) {
      const e4 = validateFutureIsoDate(vacationUntil, 'Vacation-until date');
      if (e4) return callback(e4);
    }

    const cleanSpecies = this.normalizeSpecies(species);
    const vacation = this.normalizeVacation(vacationMode, vacationUntil);

    db.run(
      `UPDATE pets
          SET name = ?, species = ?, description = ?, vacation_mode = ?, vacation_until = ?
        WHERE id = ?`,
      [
        name.trim(),
        cleanSpecies,
        (description || '').trim(),
        vacation.vacationMode ? 1 : 0,
        vacation.vacationUntil,
        id
      ],
      (err) => {
        if (err) return callback(err);
        this.getById(id, callback);
      }
    );
  },

  /**
   * Delete a pet. The schema's
   * `soft_remove_services_before_pet_delete` trigger handles
   * the cascade atomically inside SQLite: services are first
   * marked `removed=1` (preserving the audit trail), then the
   * pet row is deleted, then ON DELETE SET NULL nulls
   * service_offerings.pet_id.
   *
   * Returns the deleted id on success so call sites can confirm
   * what was removed without a follow-up read. Mirrors the
   * `{ id }` return shape used by softDelete + Availability.delete.
   *
   * @param {number} id
   * @param {(err: Error|null, result: {id: number}|null) => void} callback
   */
  delete(id, callback) {
    db.run(
      `DELETE FROM pets WHERE id = ?`,
      [id],
      (err) => {
        if (err) return callback(err);
        callback(null, { id });
      }
    );
  }
};


module.exports = petModel;

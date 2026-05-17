'use strict';

// =========================================================
// Tests for models/petModel.js
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildTestEnv, cleanupTestDb, callAsync } = require('../helpers');

const dbPath = buildTestEnv();
const petModel = require('../../models/petModel');

after(() => cleanupTestDb(dbPath));


/** Verifies single-pet lookup by primary key — shape and null handling. */
describe('petModel.getById', () => {
  /** Seed pet Rex (id 1) should come back with the correct species and vacation state. */
  it('returns Rex from the seed', async () => {
    const pet = await callAsync(cb => petModel.getById(1, cb));
    assert.equal(pet.name, 'Rex');
    assert.equal(pet.species, 'Dog');
    assert.equal(pet.vacationMode, false);
  });

  /** Non-existent pet IDs should return null. */
  it('returns null for unknown id', async () => {
    const pet = await callAsync(cb => petModel.getById(999, cb));
    assert.equal(pet, null);
  });
});


/** Verifies listing pets by owner — used for the "My Pets" page. */
describe('petModel.getByUserId', () => {
  /** Morgan (id 3) owns Luna and Kiwi in the seed data. */
  it('returns Morgan\'s two pets (Luna + Kiwi)', async () => {
    const pets = await callAsync(cb => petModel.getByUserId(3, cb));
    assert.equal(pets.length, 2);
    assert.deepEqual(pets.map(p => p.name).sort(), ['Kiwi', 'Luna']);
  });

  /** Pagination should cap the result count when limit is provided. */
  it('respects pagination opts', async () => {
    const pets = await callAsync(cb => petModel.getByUserId(3, { limit: 1 }, cb));
    assert.equal(pets.length, 1);
  });
});


/** Verifies pet creation — validation, species normalization, and the post-insert refresh path. */
describe('petModel.create', () => {
  /** Happy path: insert should return the formatted row with normalized species. */
  it('inserts and returns the formatted row', async () => {
    const pet = await callAsync(cb =>
      petModel.create(2, 'Test Pet', 'cat', 'desc', false, null, cb)
    );
    assert.equal(pet.name, 'Test Pet');
    assert.equal(pet.species, 'Cat'); // normalized
    assert.equal(pet.vacationMode, false);
    assert.equal(pet.vacationUntil, null);
  });

  /** Pet name is required — empty should fail validation. */
  it('rejects empty name', async () => {
    await assert.rejects(
      callAsync(cb => petModel.create(2, '', 'Cat', '', false, null, cb)),
      /Name is required/
    );
  });

  /** Species exceeding LIMITS.PET_SPECIES should be caught. */
  it('rejects too-long species', async () => {
    await assert.rejects(
      callAsync(cb => petModel.create(2, 'X', 'y'.repeat(41), '', false, null, cb)),
      /Species must be 40 characters or fewer/
    );
  });

  /** Vacation end dates in the past make no sense — reject them. */
  it('rejects past vacation date when vacationMode is true', async () => {
    await assert.rejects(
      callAsync(cb => petModel.create(2, 'X', 'Cat', '', true, '1999-01-01', cb)),
      /today or later/
    );
  });

  /** When not on vacation, a null end date is expected and valid. */
  it('accepts vacationUntil null when vacationMode is false', async () => {
    const pet = await callAsync(cb =>
      petModel.create(2, 'NoVac', 'Cat', '', false, null, cb)
    );
    assert.equal(pet.vacationMode, false);
  });
});


/** Verifies pet update — field changes persist and species is re-normalized. */
describe('petModel.update', () => {
  /** Updated fields should be reflected in the returned row. */
  it('updates fields and returns refreshed row', async () => {
    // Update Biscuit (id=4)
    const pet = await callAsync(cb =>
      petModel.update(4, 'Biscuit Jr', 'Cat', 'Updated desc', false, null, cb)
    );
    assert.equal(pet.name, 'Biscuit Jr');
    assert.equal(pet.description, 'Updated desc');
  });

  /** Species normalization runs on update, not just create. */
  it('normalizes species on update too', async () => {
    const pet = await callAsync(cb =>
      petModel.update(4, 'Biscuit', 'maine COON', '', false, null, cb)
    );
    assert.equal(pet.species, 'Maine Coon');
  });
});


/** Verifies hard delete — the row should be gone after deletion (cascades tested in schema/). */
describe('petModel.delete', () => {
  /** Successful delete returns the deleted ID; subsequent lookup returns null. */
  it('returns { id } and removes the row', async () => {
    const result = await callAsync(cb => petModel.delete(4, cb));
    assert.deepEqual(result, { id: 4 });
    const gone = await callAsync(cb => petModel.getById(4, cb));
    assert.equal(gone, null);
  });
});

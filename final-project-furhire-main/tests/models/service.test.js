'use strict';

// =========================================================
// Tests for models/serviceModel.js
// =========================================================

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildTestEnv, cleanupTestDb, callAsync } = require('../helpers');

const dbPath = buildTestEnv();
const serviceModel = require('../../models/serviceModel');

after(() => cleanupTestDb(dbPath));


/** Verifies the ownership lookup used by route-level authorization guards. */
describe('serviceModel.getOwnerId', () => {
  /** Service → pet → user chain should resolve to the correct owner ID. */
  it('resolves a service to the pet\'s owner', async () => {
    // Service 1 = Rex (owned by Alex, user 1)
    const ownerId = await callAsync(cb => serviceModel.getOwnerId(1, cb));
    assert.equal(ownerId, 1);
  });

  /** Non-existent service should return null, not throw. */
  it('returns null for unknown service', async () => {
    const ownerId = await callAsync(cb => serviceModel.getOwnerId(999, cb));
    assert.equal(ownerId, null);
  });
});


/** Verifies the enriched single-service read — the main detail-page data source. */
describe('serviceModel.getJoinedById', () => {
  /** Active service should return nested pet, provider, and review aggregate fields. */
  it('returns the enriched shape for an active service', async () => {
    const svc = await callAsync(cb => serviceModel.getJoinedById(3, false, cb));
    assert.equal(svc.title, 'Therapy Comfort Visit');
    assert.equal(svc.pet.name, 'Luna');
    assert.equal(svc.provider.name, 'Morgan Patel');
    assert.equal(svc.reviewCount, 1);
    assert.equal(svc.avgRating, 5);
  });

  /** Public reads must not expose soft-removed services — they should appear as not found. */
  it('hides removed services from public reads', async () => {
    // Service 6 has removed=1 in the seed
    const svc = await callAsync(cb => serviceModel.getJoinedById(6, false, cb));
    assert.equal(svc, null);
  });

  /** Admin reads should see soft-removed services for moderation purposes. */
  it('returns removed services on admin reads', async () => {
    const svc = await callAsync(cb => serviceModel.getJoinedById(6, true, cb));
    assert.equal(svc.removed, true);
  });
});


/** Verifies the public service listing — search filtering and pagination. */
describe('serviceModel.getAllVisible', () => {
  /** The seed has 6 services, one soft-removed — public listing should return 5. */
  it('returns 5 active services from the seed', async () => {
    const list = await callAsync(cb => serviceModel.getAllVisible('', cb));
    assert.equal(list.length, 5);
  });

  /** The ?q search parameter should filter services by title substring match. */
  it('filters by search term in title', async () => {
    const list = await callAsync(cb => serviceModel.getAllVisible('therapy', cb));
    assert.equal(list.length, 1);
    assert.match(list[0].title, /Therapy/i);
  });

  /** Pagination should cap the result count when limit is provided. */
  it('respects pagination', async () => {
    const list = await callAsync(cb => serviceModel.getAllVisible('', { limit: 2 }, cb));
    assert.equal(list.length, 2);
  });
});


/** Verifies the admin listing includes all services regardless of removed status. */
describe('serviceModel.getAllForAdmin', () => {
  /** Admin view should return all 6 seed services, including the one soft-removed. */
  it('includes the removed service', async () => {
    const list = await callAsync(cb => serviceModel.getAllForAdmin(cb));
    assert.equal(list.length, 6);
    const removedIds = list.filter(s => s.removed).map(s => s.id);
    assert.deepEqual(removedIds, [6]);
  });
});


/** Verifies service creation — validation, category normalization, and post-insert enriched refresh. */
describe('serviceModel.create', () => {
  /** Happy path: new service should return the enriched shape with normalized category. */
  it('inserts and returns enriched row', async () => {
    const svc = await callAsync(cb =>
      serviceModel.create(1, 'New Service', 'comfort', 'desc', 30, 45, cb)
    );
    assert.equal(svc.title, 'New Service');
    assert.equal(svc.category, 'Comfort'); // normalized
    assert.equal(svc.removed, false);
    assert.equal(svc.reviewCount, 0);
  });

  /** Negative prices are caught by validatePositiveNumber. */
  it('rejects negative price', async () => {
    await assert.rejects(
      callAsync(cb => serviceModel.create(1, 'X', 'Cat', 'd', -5, 30, cb)),
      /Price must be a positive number/
    );
  });

  /** Zero duration is not a valid service offering. */
  it('rejects zero duration', async () => {
    await assert.rejects(
      callAsync(cb => serviceModel.create(1, 'X', 'Cat', 'd', 30, 0, cb)),
      /Duration must be a positive number/
    );
  });

  /** Service title is required — empty should fail. */
  it('rejects empty title', async () => {
    await assert.rejects(
      callAsync(cb => serviceModel.create(1, '', 'Cat', 'd', 30, 30, cb)),
      /Title is required/
    );
  });
});


/** Verifies soft-delete — sets removed=1 so the service disappears from public reads but persists for audit. */
describe('serviceModel.softDelete', () => {
  /** Soft-delete should return the ID and make the service invisible to public reads. */
  it('flips removed=1 and returns { id }', async () => {
    const result = await callAsync(cb => serviceModel.softDelete(1, cb));
    assert.deepEqual(result, { id: 1 });
    // Public read should now miss
    const svc = await callAsync(cb => serviceModel.getJoinedById(1, false, cb));
    assert.equal(svc, null);
  });
});

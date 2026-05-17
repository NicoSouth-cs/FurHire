-- =========================================================
-- FurHire — Demo seed (create_data.sql)
-- ---------------------------------------------------------
-- Populates a freshly created database with enough data to
-- exercise every page in the app without anyone needing to
-- hand-craft rows.
--
-- Loaded automatically by models/db.js on first boot, AFTER
-- create_tables.sql has applied the schema. Skipped on
-- subsequent boots because the seed uses fixed primary keys
-- (1..N) and would conflict with itself on re-run.
--
-- Personas (matched to the design proposal pp. 12-14):
--   1. Alex Cruz     — provider with one trained dog (Rex)
--   2. Jamie Lee     — customer planning events
--   3. Morgan Patel  — provider with multiple pets (Luna, Kiwi)
--   4. Taylor Kim    — customer
--   5. Admin         — moderator
-- =========================================================

PRAGMA foreign_keys = ON;


-- ---------------------------------------------------------
-- users — five demo accounts.
-- ---------------------------------------------------------
-- @furhire.test addresses are fake; the OAuth flow won't
-- accept them in production. They exist so route/UI tests
-- can simulate signed-in users by writing the cached object
-- to localStorage directly.
INSERT INTO users (id, google_id, name, email, suspended, created_at, is_admin) VALUES
    (1, 'google-alex-001',   'Alex Cruz',    'alex@furhire.test',   0, '2026-04-01T09:00:00Z', 0),
    (2, 'google-jamie-002',  'Jamie Lee',    'jamie@furhire.test',  0, '2026-04-01T09:05:00Z', 0),
    (3, 'google-morgan-003', 'Morgan Patel', 'morgan@furhire.test', 0, '2026-04-01T09:10:00Z', 0),
    (4, 'google-taylor-004', 'Taylor Kim',   'taylor@furhire.test', 0, '2026-04-01T09:15:00Z', 0),
    (5, 'google-admin-005',  'Admin',        'admin@furhire.test',  0, '2026-04-01T09:20:00Z', 1);


-- ---------------------------------------------------------
-- pets — four demo pets across the providers.
-- ---------------------------------------------------------
-- vacation_mode and vacation_until are listed explicitly so
-- the seed is self-documenting; Kiwi is intentionally on
-- vacation so the service-detail page banner is visible
-- without anyone having to hand-edit the DB to demo it.
INSERT INTO pets (id, user_id, name, species, description, vacation_mode, vacation_until) VALUES
    (1, 1, 'Rex',     'Dog',    'Trained golden retriever who performs a 20-trick routine and loves meeting new people at events.', 0, NULL),
    (2, 3, 'Luna',    'Dog',    'Certified therapy dog — gentle, patient, great with kids and seniors.',                            0, NULL),
    (3, 3, 'Kiwi',    'Parrot', 'Talking macaw with a 60-phrase vocabulary — a hit at birthday parties and school visits.',         1, '2027-12-31'),
    (4, 2, 'Biscuit', 'Cat',    'Calm Maine Coon who enjoys short companionship visits.',                                           0, NULL);


-- ---------------------------------------------------------
-- service_offerings — six listings, mostly active.
-- ---------------------------------------------------------
-- Listing 6 is intentionally `removed=1` so the admin moderation
-- page has at least one soft-removed row to display, and so any
-- tests that exercise the public/admin-visibility split have a
-- concrete sample to assert against.
INSERT INTO service_offerings (id, pet_id, title, category, description, price, duration, removed) VALUES
    (1, 1, 'Birthday Party Trick Show', 'Entertainment', 'Rex performs a 20-trick routine perfect for kids'' parties and small gatherings. Includes jumps, weave-poles, and crowd interaction.', 75, 45, 0),
    (2, 1, 'Meet-the-Dog School Visit', 'Education', 'A friendly classroom visit that teaches kids about responsible pet care with live demonstrations.', 60, 30, 0),
    (3, 2, 'Therapy Comfort Visit', 'Comfort', 'A calm in-home or facility visit for companionship, relaxation, and stress relief.', 40, 60, 0),
    (4, 2, 'Reading Buddy Session', 'Education', 'Luna sits patiently while children read aloud — a gentle confidence-builder.', 35, 30, 0),
    (5, 3, 'Talking Parrot Meet & Greet', 'Entertainment', 'Kiwi chats with guests using a 60-phrase vocabulary — perfect for unusual event experiences.', 50, 30, 0),
    (6, 1, 'Old Listing (discontinued)', 'Entertainment', 'This listing is no longer active.', 20, 15, 1);


-- ---------------------------------------------------------
-- availability_slots — weekly recurring windows.
-- ---------------------------------------------------------
-- Each row says "this service is bookable on this day, between
-- these times." The booking trigger checks new bookings against
-- these windows. Day-of-week strings must match the CHECK
-- constraint in availability_slots ('Mon'..'Sun').
INSERT INTO availability_slots (id, service_id, day_of_week, start_time, end_time) VALUES
    (1, 1, 'Sat', '10:00', '17:00'),  -- Rex Birthday Party
    (2, 1, 'Sun', '12:00', '17:00'),
    (3, 2, 'Tue', '09:00', '14:00'),  -- Rex School Visit
    (4, 2, 'Thu', '09:00', '14:00'),
    (5, 3, 'Mon', '09:00', '12:00'),  -- Luna Therapy
    (6, 3, 'Wed', '13:00', '17:00'),
    (7, 4, 'Sat', '10:00', '13:00'),  -- Luna Reading Buddy
    (8, 5, 'Fri', '15:00', '19:00'),  -- Kiwi Meet & Greet
    (9, 5, 'Sat', '11:00', '15:00');


-- ---------------------------------------------------------
-- booking_requests — seven bookings spanning the state machine.
-- ---------------------------------------------------------
-- All start as 'pending' (the validate_booking_request_insert
-- trigger enforces this) and are then UPDATE'd into their
-- final state below. created_at gives each row a realistic
-- chronological position relative to its `date`.
--
-- Mix of past + upcoming dates so the demo shows:
--   - completed bookings + reviews          (past)
--   - upcoming accepted booking             (My Bookings)
--   - pending requests waiting on provider  (Provider Requests)
--   - declined / cancelled audit history    (past)
--
-- All future dates here fall on the same days-of-week as the
-- matching service's availability_slots above so the trigger
-- validation passes on insert.
--
-- The future-dated rows are pinned ~19 months out (2027-12) so
-- the seed stays demo-relevant for the project's lifetime without
-- needing to update dates each rehearsal. If the system clock
-- ever advances past these dates, run `npm run db:reset` after
-- editing the dates here to push them forward again.
INSERT INTO booking_requests (id, service_id, customer_id, date, start_time, end_time, status, created_at) VALUES
    (1, 3, 2, '2026-04-06', '10:00', '11:00', 'pending', '2026-04-01T08:00:00Z'),  -- Mon, Luna therapy → completed + reviewed
    (2, 5, 4, '2026-04-10', '16:00', '16:30', 'pending', '2026-04-05T10:00:00Z'),  -- Fri, Kiwi meet&greet → completed + reviewed
    (3, 1, 2, '2027-12-25', '14:00', '14:45', 'pending', '2026-05-04T14:00:00Z'),  -- Sat (FUTURE), Rex party → accepted
    (4, 2, 4, '2027-12-28', '10:00', '10:30', 'pending', '2026-05-06T09:30:00Z'),  -- Tue (FUTURE), Rex school visit → still pending
    (5, 4, 2, '2027-12-25', '11:00', '11:30', 'pending', '2026-05-06T15:45:00Z'),  -- Sat (FUTURE), Luna reading buddy → still pending
    (6, 1, 4, '2026-04-19', '15:00', '15:45', 'pending', '2026-04-15T11:00:00Z'),  -- Sun, Rex party → declined
    (7, 5, 2, '2026-04-11', '12:00', '12:30', 'pending', '2026-04-09T16:30:00Z');  -- Sat, Kiwi meet&greet → cancelled

-- Drive each booking through its state machine. Status transitions
-- are gated by the validate_booking_status_update trigger; we
-- follow the legal paths (pending → accepted → completed, etc.).
UPDATE booking_requests SET status = 'accepted'  WHERE id = 1;
UPDATE booking_requests SET status = 'completed' WHERE id = 1;

UPDATE booking_requests SET status = 'accepted'  WHERE id = 2;
UPDATE booking_requests SET status = 'completed' WHERE id = 2;

-- Booking 3: accepted but in the future ("upcoming" demo state).
UPDATE booking_requests SET status = 'accepted'  WHERE id = 3;

-- Bookings 4 & 5 stay 'pending' so the Provider Requests page has
-- something for the provider to act on in the demo.

-- Past audit-trail rows.
UPDATE booking_requests SET status = 'declined'  WHERE id = 6;
UPDATE booking_requests SET status = 'cancelled' WHERE id = 7;


-- ---------------------------------------------------------
-- reviews — two reviews on the two completed bookings.
-- ---------------------------------------------------------
-- The validate_review_insert trigger refuses anything else, so
-- only bookings 1 and 2 (status = 'completed' above) are eligible
-- here. Both completed bookings are reviewed so the marketplace
-- shows non-trivial avgRating + reviewCount on those services.
INSERT INTO reviews (id, booking_id, rating, comment, created_at) VALUES
    (1, 1, 5, 'Luna was wonderfully calm — highly recommend the therapy visit.', '2026-04-12T09:00:00Z'),
    (2, 2, 4, 'Kiwi stole the show at our event. Great entertainment.', '2026-04-12T09:05:00Z');

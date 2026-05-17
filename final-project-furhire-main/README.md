# FurHire

[![Tests](https://github.com/GKK-III/FurHire/actions/workflows/test.yml/badge.svg)](https://github.com/GKK-III/FurHire/actions/workflows/test.yml)

A pet-services marketplace for the Lafayette College community. Pet
owners list services their pets offer (a therapy dog visit, a
trick-show birthday party, a parrot meet-and-greet) and customers
book sessions through a calendar of weekly availability. CS205 final
project.

---

## Features

- **Google OAuth sign-in** restricted to `@lafayette.edu` accounts
  (configurable via `ALLOWED_GOOGLE_DOMAIN`)
- **Marketplace browse** with search + filters by category, species,
  price, and rating
- **Pet profiles** with vacation mode (pets can pause new bookings
  for a chosen end date)
- **Service listings** anchored to a pet, with weekly recurring
  availability slots
- **Booking state machine** — pending → accepted/declined/cancelled,
  accepted → completed/cancelled — enforced by SQLite triggers
- **One review per completed booking** with star rating and comment
- **Admin moderation** — soft-remove listings, suspend/reinstate
  users (admins can't be suspended)
- **httpOnly cookie session** with 24-hour JWT, plus a Passport
  session scoped to the OAuth handshake

## Tech stack

- **Backend**: Node.js 20+, Express 5, SQLite (via `sqlite3`),
  Passport + Google OAuth 2.0, JWT
- **Frontend**: vanilla HTML / CSS / ES6 — no bundler, no framework
- **Testing**: Node's built-in test runner (`node --test`) +
  supertest. 222 tests, ~88% line coverage, ~750ms run time

## Quick start

```bash
git clone https://github.com/GKK-III/FurHire.git
cd FurHire
npm install
cp .env.example .env          # fill in Google OAuth credentials
npm start                      # http://localhost:3000
```

The first boot auto-applies `SQL/create_tables.sql` + the demo seed
in `SQL/create_data.sql` to a fresh `SQL/furhire.db`. No manual SQL
step needed.

### `.env` setup

Minimum to run:

```
GOOGLE_CLIENT_ID=…
GOOGLE_CLIENT_SECRET=…
GOOGLE_CALLBACK_URL=http://localhost:3000/auth/google/callback
SESSION_SECRET=…    # any random string, e.g. `openssl rand -hex 32`
JWT_SECRET=…        # ditto
PORT=3000
ALLOWED_GOOGLE_DOMAIN=lafayette.edu   # or `gmail.com` for testing
```

Create the OAuth client at
[console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials).
The redirect URI must exactly match `GOOGLE_CALLBACK_URL`.

## Project layout

```
.
├── server.js                  Express app + route table (1100 lines, monolithic by design)
├── middleware/
│   └── requestLogger.js       One log line per request → requests.log
├── models/
│   ├── db.js                  SQLite handle + auto-bootstrap on first boot
│   ├── _validation.js         Shared length/format/range helpers
│   ├── userModel.js           Google OAuth upsert, suspension, profile
│   ├── petModel.js            Pet CRUD + vacation mode + species normalization
│   ├── serviceModel.js        Service CRUD + enriched JOIN reads
│   ├── availabilityModel.js   Weekly recurring slots
│   ├── bookingModel.js        Booking lifecycle + slot uniqueness
│   └── reviewModel.js         Reviews (one per booking, completed only)
├── tools/
│   └── log.js                 Timestamped file-logger (ported from CS205 Lab 4)
├── public/
│   ├── *.html                 22 pages — index, login, dashboard, etc.
│   ├── js/                    Frontend controllers (vanilla ES6)
│   └── css/styles.css         "Warm & cozy" theme — terracotta primary, cream surfaces
├── SQL/
│   ├── create_tables.sql      Schema + triggers (state machine, validation)
│   ├── create_data.sql        Demo seed: 5 users, 4 pets, 6 services, 7 bookings, 2 reviews
│   └── drop_tables.sql        Manual reset (auto-bootstrap usually makes this unnecessary)
├── tests/
│   ├── helpers.js             buildTestEnv(), authCookieFor(), promisifyDb()
│   ├── unit/                  Validators, formatters, frontend pure helpers, log
│   ├── models/                One test file per model
│   ├── routes/                supertest-driven HTTP route tests
│   └── schema/                Trigger + cascade tests via raw SQL
└── .github/workflows/
    └── test.yml               CI: install → npm test on every push + PR
```

## Testing

```bash
npm test              # 222 tests, ~750ms
npm run test:watch    # re-run on change
npm run coverage      # with --experimental-test-coverage
```

CI runs the full suite on every push and pull request to `main`.
Failures block merges.

## API

All routes return JSON. Auth uses an httpOnly `furhire_session`
cookie carrying a 24-hour JWT.

| Method  | Path                                  | Auth      | Notes |
|---------|---------------------------------------|-----------|-------|
| GET     | `/health`                             | —         | Liveness |
| GET     | `/auth/google`                        | —         | OAuth start |
| GET     | `/auth/google/callback`               | —         | OAuth callback |
| POST    | `/auth/logout`                        | —         | Clear session |
| GET/PUT | `/api/auth/me`                        | user      | Read/update own name |
| GET     | `/api/providers/:id`                  | —         | Provider profile + visible services |
| CRUD    | `/api/pets[/:id]`                     | user      | Pets owned by caller |
| CRUD    | `/api/services[/:id]`                 | user      | List public, mutate as owner |
| CRUD    | `/api/services/:id/availability`      | owner     | Weekly slots |
| DELETE  | `/api/availability/:slotId`           | owner     | |
| GET/POST| `/api/bookings[?role=customer\|provider]` | user  | List by role / create |
| PUT     | `/api/bookings/:id/{accept,decline,complete,cancel}` | role-gated | State transitions |
| GET     | `/api/services/:id/reviews`           | —         | Public review list |
| POST    | `/api/reviews`                        | customer  | One per completed booking |
| GET     | `/api/admin/services`                 | admin     | Includes soft-removed |
| GET     | `/api/admin/users`                    | admin     | |
| DELETE  | `/api/admin/services/:id`             | admin     | Soft-remove |
| PUT     | `/api/admin/users/:id/{suspend,unsuspend}` | admin | |

## Conventions

- **Models export plain object literals**, not classes — server.js
  imports them directly with no `new`.
- **All input validation lives in the model layer** (`models/_validation.js`).
  Route handlers do auth + ownership checks; models reject bad data.
- **Soft-delete** for services (`removed` flag) so historical
  bookings/reviews resolve. Hard-delete for pets, but a trigger
  (`soft_remove_services_before_pet_delete`) marks the pet's services
  removed first to preserve the audit trail.
- **createdAt** is always written as `new Date().toISOString()`
  (ISO-Z) so JS Date parsing is consistent across the seed and live
  rows.
- **Comments explain why**, not what. Function bodies are usually
  short enough to read; the JSDoc + inline comments cover intent
  and non-obvious choices (e.g. "this trigger handles cascade
  atomically — no explicit BEGIN needed").

## Troubleshooting

- **`SQLITE_ERROR: no such table: users`** — your `SQL/furhire.db`
  is empty. Delete it (`rm SQL/furhire.db`) and `npm start`; the
  auto-bootstrap will recreate the schema + seed.
- **OAuth says "Google sign-in failed"** — check that
  `GOOGLE_CALLBACK_URL` in `.env` matches the "Authorized redirect
  URIs" list in your Google Cloud Console OAuth client exactly.
- **Sign-in fails with "Lafayette account required"** — set
  `ALLOWED_GOOGLE_DOMAIN=gmail.com` in `.env` (or whatever domain
  you're testing with).
- **Tests fail on a fresh clone with "command not found: sqlite3"** —
  install the SQLite CLI: `brew install sqlite3` on macOS,
  `apt-get install sqlite3` on Ubuntu.

## License

Course project — not licensed for external use.

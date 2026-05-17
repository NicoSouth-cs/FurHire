/**
 * @module server
 * @description Express server for the FurHire pet-services marketplace.
 * Handles Google OAuth authentication, JWT session management, and CRUD
 * APIs for users, pets, services, availability, bookings, and reviews.
 */

require('dotenv').config();

const express = require('express');
const path = require('path');
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');

// Models. Each module exports a plain object — no `new` needed.
// (Earlier versions wrapped these in single-instance classes;
// the wrapper added no behavior so it was collapsed.)
const userModel         = require('./models/userModel');
const petModel          = require('./models/petModel');
const serviceModel      = require('./models/serviceModel');
const availabilityModel = require('./models/availabilityModel');
const bookingModel      = require('./models/bookingModel');
const reviewModel       = require('./models/reviewModel');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

// Request log: one timestamped line per request to
// requests.log (project root, gitignored). Mounted before any
// route so even 404s and redirects show up in the trail.
const requestLogger = require('./middleware/requestLogger');
app.use(requestLogger);

// Body size limits — 200 KB is generous for any legitimate
// payload in this app (longest field is service description at
// 2000 chars). Without limits, an attacker could exhaust memory
// with one giant request body.
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: true, limit: '200kb' }));
app.use(cookieParser());

app.use(
  session({
    secret: process.env.SESSION_SECRET || 'change-this-session-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: false // Set to true in production behind HTTPS
    }
  })
);

app.use(passport.initialize());
app.use(passport.session());

app.use(express.static(PUBLIC_DIR));

/**
 * Send a JSON error response. When `status >= 500` and an
 * `error` is supplied, the original error is logged server-side
 * before the (deliberately generic) message goes back to the
 * client. Without this, every `if (err) return sendError(res,
 * 500, 'Server error')` site would silently swallow the bug.
 *
 * @param {import('express').Response} res
 * @param {number} status — HTTP status code
 * @param {string} message — body returned to the client
 * @param {Error}  [error] — optional original error to log on 5xx
 */
function sendError(res, status, message, error) {
  if (status >= 500 && error) {
    console.error('[server error]', message, '|', error.message);
  }
  res.status(status).json({ message });
}


/**
 * Validate that a route param is a positive integer. Sends a
 * 400 + returns null if not. Eliminates the silent
 * "Number(req.params.id) → NaN → row-not-found → 404" pattern
 * that hides bad client input behind a misleading status code.
 *
 * Usage:
 *   const petId = parseId(req, res); if (petId === null) return;
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {string} [name='id'] — the URL param name
 * @returns {number|null}
 */
function parseId(req, res, name = 'id') {
  const n = Number(req.params[name]);
  if (!Number.isInteger(n) || n < 1) {
    sendError(res, 400, `Invalid ${name}`);
    return null;
  }
  return n;
}

/**
 * Redirect to the login page with an error message in the query string.
 * @param {import('express').Response} res - Express response object.
 * @param {string} message - Error description appended as a query parameter.
 */
function redirectLoginError(res, message) {
  res.redirect('/login.html?error=' + encodeURIComponent(message));
}

// Cascading fallback: prefer a dedicated JWT secret, then the legacy app-token
// secret, then the session secret, and finally a hardcoded default for local dev.
const JWT_SECRET =
  process.env.JWT_SECRET ||
  process.env.APP_TOKEN_SECRET ||
  process.env.SESSION_SECRET ||
  'change-this-token-secret';

const COOKIE_NAME = 'furhire_session';

// Demo-mode flag. When `FURHIRE_DEMO_MODE=true` is set in the env,
// a thin POST /auth/dev-login route is mounted that signs a session
// cookie for any seeded user without going through Google OAuth.
// Off by default — production and the test suite never see this route.
// Used during live demos so the presenter can switch between Alex /
// Jamie / Morgan / Taylor / Admin in one browser, one tab.
const DEMO_MODE_ENABLED = process.env.FURHIRE_DEMO_MODE === 'true';

/**
 * Create a signed JWT encoding the given user ID with a 24-hour expiry.
 * @param {number} userId - The user's database ID.
 * @returns {string} Signed JWT string.
 */
function signSessionToken(userId) {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '24h' });
}

/**
 * Extract the authenticated user from the session cookie on a request.
 * @param {import('express').Request} req - Express request object.
 * @param {function(Error|null, Object|null): void} callback - Receives (err, user).
 */
function getUserFromRequest(req, callback) {
  const token = req.cookies && req.cookies[COOKIE_NAME];

  if (!token) {
    return callback(null, null);
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);

    userModel.getById(payload.sub, (err, user) => {
      if (err) return callback(err);
      callback(null, user || null);
    });
  } catch (_) {
    return callback(null, null);
  }
}

/**
 * Express middleware that rejects unauthenticated or suspended users.
 * On success, attaches the user object to `req.user`.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireAuth(req, res, next) {
  getUserFromRequest(req, (err, user) => {
    if (err) {
      return sendError(res, 500, 'Server error', err);
    }

    if (!user) {
      return sendError(res, 401, 'Not authenticated');
    }

    if (user.suspended) {
      return sendError(res, 403, 'This account has been suspended');
    }

    req.user = user;
    next();
  });
}

/**
 * Express middleware that rejects non-admin users (must run after requireAuth).
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireAdmin(req, res, next) {
  if (!req.user || !req.user.isAdmin) {
    return sendError(res, 403, 'Admin privileges required');
  }
  next();
}

/**
 * Seed a newly registered user with a starter pet, service, and two availability slots.
 * @param {Object} user - The newly created user record.
 * @param {number} user.id - User's database ID.
 * @param {string} [user.name] - User's display name (used to derive the pet name).
 * @param {function(Error|null): void} callback - Called with an error or null on success.
 */
function createStarterDataForNewUser(user, callback) {
  const firstName = String(user.name || 'My').trim().split(/\s+/)[0] || 'My';

  const starterPetName = `${firstName}'s Pup`;
  const starterPetSpecies = 'Dog';
  const starterPetDescription =
    'Starter pet profile created automatically so you can begin listing services right away.';

  petModel.create(
    user.id,
    starterPetName,
    starterPetSpecies,
    starterPetDescription,
    false,    // vacationMode — starter pet is not on vacation
    null,     // vacationUntil
    (petErr, pet) => {
      if (petErr) return callback(petErr);

      const starterServiceTitle = 'Meet-and-Greet Visit';
      const starterServiceCategory = 'Entertainment';
      const starterServiceDescription =
        'Starter service listing created automatically for new users. Edit this with your real details.';
      const starterPrice = 25;
      const starterDuration = 30;

      serviceModel.create(
        pet.id,
        starterServiceTitle,
        starterServiceCategory,
        starterServiceDescription,
        starterPrice,
        starterDuration,
        (serviceErr, service) => {
          if (serviceErr) return callback(serviceErr);

          availabilityModel.create(service.id, 'Sat', '10:00', '12:00', (slotErr1) => {
            if (slotErr1) return callback(slotErr1);

            availabilityModel.create(service.id, 'Sun', '13:00', '15:00', (slotErr2) => {
              if (slotErr2) return callback(slotErr2);
              callback(null);
            });
          });
        }
      );
    }
  );
}

// Passport sessions store the full OAuth profile object, not a DB user ID.
// Real authentication is handled by the JWT cookie; Passport sessions are
// only used as a passthrough during the OAuth handshake.
passport.serializeUser((user, done) => {
  done(null, user);
});

passport.deserializeUser((user, done) => {
  done(null, user);
});

const googleOauthConfigured =
  !!process.env.GOOGLE_CLIENT_ID &&
  !!process.env.GOOGLE_CLIENT_SECRET &&
  !!process.env.GOOGLE_CALLBACK_URL;

if (googleOauthConfigured) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: process.env.GOOGLE_CALLBACK_URL
      },
      (accessToken, refreshToken, profile, done) => {
        const primaryEmail =
          profile &&
          Array.isArray(profile.emails) &&
          profile.emails.length > 0
            ? profile.emails[0].value
            : null;

        const displayName =
          (profile && profile.displayName) ||
          (primaryEmail ? primaryEmail.split('@')[0] : 'User');

        done(null, {
          googleId: profile.id,
          email: primaryEmail,
          name: displayName
        });
      }
    )
  );
} else {
  console.warn('Google OAuth is not configured yet. Fill in your .env file to enable it.');
}

/**
 * GET /health — cheap diagnostic endpoint. Returns process
 * uptime + a status flag. Used by future deploy platforms /
 * uptime monitors / TAs poking at the server without needing
 * to log in. No auth required.
 */
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString()
  });
});


/** GET /auth/google — initiate Google OAuth login flow. */
app.get('/auth/google', (req, res, next) => {
  if (!googleOauthConfigured) {
    return redirectLoginError(res, 'Google OAuth not configured');
  }

  passport.authenticate('google', {
    scope: ['profile', 'email'],
    prompt: 'select_account'
  })(req, res, next);
});

/** GET /auth/google/callback — handle the OAuth redirect, create or find the user, and set the session cookie. */
app.get('/auth/google/callback', (req, res, next) => {
  if (!googleOauthConfigured) {
    return redirectLoginError(res, 'Google OAuth not configured');
  }

  passport.authenticate(
    'google',
    {
      failureRedirect: '/login.html?error=auth_failed',
      session: true
    },
    (err, oauthUser) => {
      if (err || !oauthUser) {
        return redirectLoginError(res, 'auth_failed');
      }

      const email = String(oauthUser.email || '').trim().toLowerCase();
      const googleId = String(oauthUser.googleId || '').trim();
      const name = String(oauthUser.name || '').trim();
      // Domain gate: only Lafayette College Google accounts may sign in by default.
      const allowedDomain = String(process.env.ALLOWED_GOOGLE_DOMAIN || 'lafayette.edu')
        .trim()
        .toLowerCase();

      if (!email || !googleId || !name) {
        return redirectLoginError(res, 'auth_failed');
      }

      if (!email.endsWith('@' + allowedDomain)) {
        return redirectLoginError(res, 'Lafayette account required');
      }

      userModel.findOrCreateGoogleUser(googleId, email, name, (dbErr, result) => {
        if (dbErr || !result || !result.user) {
          return redirectLoginError(res, 'auth_failed');
        }

        const user = result.user;
        const isNewUser = result.isNewUser;

        if (user.suspended) {
          return redirectLoginError(res, 'Account suspended');
        }

        const finishLogin = () => {
          const token = signSessionToken(user.id);

          res.cookie(COOKIE_NAME, token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: false, // Set to true in production behind HTTPS
            maxAge: 24 * 60 * 60 * 1000
          });

          const params = new URLSearchParams({
            user: JSON.stringify(user)
          });

          res.redirect('/oauth-landing.html?' + params.toString());
        };

        if (isNewUser) {
          return createStarterDataForNewUser(user, (starterErr) => {
            if (starterErr) {
              return redirectLoginError(res, 'starter_data_failed');
            }
            finishLogin();
          });
        }

        finishLogin();
      });
    }
  )(req, res, next);
});

/** POST /auth/logout — clear the session cookie and destroy the server-side session. */
app.post('/auth/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME);

  const finish = () => res.status(204).end();

  if (typeof req.logout === 'function') {
    req.logout(() => {
      if (req.session) {
        req.session.destroy(() => finish());
      } else {
        finish();
      }
    });
  } else if (req.session) {
    req.session.destroy(() => finish());
  } else {
    finish();
  }
});

/**
 * GET /api/_demo_mode — report whether the dev-login affordance is
 * mounted. The frontend uses this to decide whether to show the
 * "Demo login" link on /login.html. No auth required; it leaks
 * nothing more than a boolean already implied by the route table.
 */
app.get('/api/_demo_mode', (req, res) => {
  res.json({ enabled: DEMO_MODE_ENABLED });
});

// Demo-only dev-login route. Mounted only when FURHIRE_DEMO_MODE=true.
// Lets a presenter switch between seeded users (Alex / Jamie / Morgan /
// Taylor / Admin) without driving the full Google OAuth flow each time.
// Same JWT/cookie shape as /auth/google/callback so requireAuth can't
// tell the two paths apart downstream.
if (DEMO_MODE_ENABLED) {
  app.post('/auth/dev-login', (req, res) => {
    const userId = parseInt(req.body && req.body.userId, 10);
    if (!Number.isInteger(userId) || userId < 1) {
      return sendError(res, 400, 'userId is required');
    }

    userModel.getById(userId, (err, user) => {
      if (err) return sendError(res, 500, 'Server error', err);
      if (!user) return sendError(res, 404, 'User not found');
      if (user.suspended) return sendError(res, 403, 'Account suspended');

      const token = signSessionToken(user.id);
      res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        maxAge: 24 * 60 * 60 * 1000
      });
      res.json({ user });
    });
  });
}

/** GET /api/auth/me — return the currently authenticated user. */
app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json(req.user);
});

/** PUT /api/auth/me — update the authenticated user's display name. */
app.put('/api/auth/me', requireAuth, (req, res) => {
  const { name } = req.body || {};

  if (!name || !String(name).trim()) {
    return sendError(res, 400, 'Name is required');
  }

  userModel.updateName(req.user.id, String(name), (err, updatedUser) => {
    if (err) return sendError(res, 500, 'Server error', err);
    res.json(updatedUser);
  });
});

/** GET /api/providers/:id — return a provider's profile and their visible services. */
app.get('/api/providers/:id', (req, res) => {
  const providerId = parseId(req, res); if (providerId === null) return;

  userModel.getById(providerId, (userErr, user) => {
    if (userErr) return sendError(res, 500, 'Server error', userErr);
    if (!user) return sendError(res, 404, 'Provider not found');

    serviceModel.getAllVisible('', (serviceErr, services) => {
      if (serviceErr) return sendError(res, 500, 'Server error', serviceErr);

      const providerServices = services.filter(
        (service) => service.provider && service.provider.id === providerId
      );

      res.json({
        provider: user,
        services: providerServices
      });
    });
  });
});

/** GET /api/pets — list the authenticated user's pets (requires userId=me). */
app.get('/api/pets', requireAuth, (req, res) => {
  if (req.query.userId !== 'me') {
    return sendError(res, 400, 'Only userId=me is supported');
  }

  petModel.getByUserId(req.user.id, (err, pets) => {
    if (err) return sendError(res, 500, 'Server error', err);
    res.json(pets);
  });
});

/** GET /api/pets/:id — return a single pet by ID (owner or admin only). */
app.get('/api/pets/:id', requireAuth, (req, res) => {
  const petId = parseId(req, res); if (petId === null) return;

  petModel.getById(petId, (err, pet) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!pet) return sendError(res, 404, 'Pet not found');

    if (pet.userId !== req.user.id && !req.user.isAdmin) {
      return sendError(res, 403, 'Not authorized');
    }

    res.json(pet);
  });
});

/** POST /api/pets — create a new pet for the authenticated user. */
app.post('/api/pets', requireAuth, (req, res) => {
  const { name, species, description, vacationMode, vacationUntil } = req.body || {};

  if (!name || !species) {
    return sendError(res, 400, 'Name and species are required');
  }

  petModel.create(
    req.user.id,
    name,
    species,
    description || '',
    vacationMode,
    vacationUntil,
    (err, pet) => {
      if (err) return sendError(res, 500, 'Server error', err);
      res.json(pet);
    }
  );
});

/** PUT /api/pets/:id — update an existing pet (owner only). */
app.put('/api/pets/:id', requireAuth, (req, res) => {
  const petId = parseId(req, res); if (petId === null) return;
  const { name, species, description, vacationMode, vacationUntil } = req.body || {};

  if (!name || !species) {
    return sendError(res, 400, 'Name and species are required');
  }

  petModel.getById(petId, (err, pet) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!pet) return sendError(res, 404, 'Pet not found');
    if (pet.userId !== req.user.id) return sendError(res, 403, 'Not authorized');

    petModel.update(
      petId,
      name,
      species,
      description || '',
      vacationMode,
      vacationUntil,
      (updateErr, updatedPet) => {
        if (updateErr) return sendError(res, 500, 'Server error', updateErr);
        res.json(updatedPet);
      }
    );
  });
});

/** DELETE /api/pets/:id — delete a pet (owner only). */
app.delete('/api/pets/:id', requireAuth, (req, res) => {
  const petId = parseId(req, res); if (petId === null) return;

  petModel.getById(petId, (err, pet) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!pet) return sendError(res, 404, 'Pet not found');
    if (pet.userId !== req.user.id) return sendError(res, 403, 'Not authorized');

    petModel.delete(petId, (deleteErr) => {
      if (deleteErr) return sendError(res, 500, 'Server error', deleteErr);
      res.json({ id: petId });
    });
  });
});

/** GET /api/services — list all visible services, optionally filtered by search query `q`. */
app.get('/api/services', (req, res) => {
  const q = req.query.q || '';

  serviceModel.getAllVisible(q, (err, services) => {
    if (err) return sendError(res, 500, 'Server error', err);
    res.json(services);
  });
});

/** GET /api/services/:id — return a single visible service by ID. */
app.get('/api/services/:id', (req, res) => {
  const serviceId = parseId(req, res); if (serviceId === null) return;

  serviceModel.getByIdVisible(serviceId, (err, service) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!service) return sendError(res, 404, 'Service not found');
    res.json(service);
  });
});

/** POST /api/services — create a new service linked to one of the user's pets. */
app.post('/api/services', requireAuth, (req, res) => {
  const { petId, title, category, description, price, duration } = req.body || {};

  if (!petId || !title || !category || !description) {
    return sendError(res, 400, 'Missing required fields');
  }

  const numericPrice = Number(price);
  const numericDuration = Number(duration);

  if (numericPrice <= 0) return sendError(res, 400, 'Enter a positive price');
  if (numericDuration <= 0) return sendError(res, 400, 'Enter a positive duration');

  petModel.getById(Number(petId), (err, pet) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!pet) return sendError(res, 404, 'Pet not found');
    if (pet.userId !== req.user.id) return sendError(res, 403, 'You do not own this pet');

    serviceModel.create(
      Number(petId),
      title,
      category,
      description,
      numericPrice,
      numericDuration,
      (createErr, service) => {
        if (createErr) return sendError(res, 500, 'Server error', createErr);
        res.json(service);
      }
    );
  });
});

/** PUT /api/services/:id — update an existing service (owner only). */
app.put('/api/services/:id', requireAuth, (req, res) => {
  const serviceId = parseId(req, res); if (serviceId === null) return;
  const { title, category, description, price, duration } = req.body || {};

  if (!title || !category || !description) {
    return sendError(res, 400, 'Missing required fields');
  }

  const numericPrice = Number(price);
  const numericDuration = Number(duration);

  if (numericPrice <= 0) return sendError(res, 400, 'Enter a positive price');
  if (numericDuration <= 0) return sendError(res, 400, 'Enter a positive duration');

  serviceModel.getRawById(serviceId, (err, service) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!service) return sendError(res, 404, 'Service not found');

    serviceModel.getOwnerId(serviceId, (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);
      if (ownerId !== req.user.id) return sendError(res, 403, 'Not authorized');

      serviceModel.update(
        serviceId,
        title,
        category,
        description,
        numericPrice,
        numericDuration,
        (updateErr, updatedService) => {
          if (updateErr) return sendError(res, 500, 'Server error', updateErr);
          res.json(updatedService);
        }
      );
    });
  });
});

/** DELETE /api/services/:id — soft-delete a service (owner only). */
app.delete('/api/services/:id', requireAuth, (req, res) => {
  const serviceId = parseId(req, res); if (serviceId === null) return;

  serviceModel.getRawById(serviceId, (err, service) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!service) return sendError(res, 404, 'Service not found');

    serviceModel.getOwnerId(serviceId, (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);
      if (ownerId !== req.user.id) return sendError(res, 403, 'Not authorized');

      serviceModel.softDelete(serviceId, (deleteErr) => {
        if (deleteErr) return sendError(res, 500, 'Server error', deleteErr);
        res.json({ id: serviceId });
      });
    });
  });
});

/** GET /api/services/:id/availability — list availability slots for a service. */
app.get('/api/services/:id/availability', (req, res) => {
  const serviceId = parseId(req, res); if (serviceId === null) return;

  serviceModel.getRawById(serviceId, (err, service) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!service || service.removed) return sendError(res, 404, 'Service not found');

    availabilityModel.getByServiceId(serviceId, (slotErr, slots) => {
      if (slotErr) return sendError(res, 500, 'Server error', slotErr);
      res.json(slots);
    });
  });
});

/** POST /api/services/:id/availability — add an availability slot to a service (owner only). */
app.post('/api/services/:id/availability', requireAuth, (req, res) => {
  const serviceId = parseId(req, res); if (serviceId === null) return;
  const { dayOfWeek, startTime, endTime } = req.body || {};

  if (!dayOfWeek || !startTime || !endTime) {
    return sendError(res, 400, 'All fields required');
  }

  if (endTime <= startTime) {
    return sendError(res, 400, 'End time must be after start time');
  }

  serviceModel.getRawById(serviceId, (err, service) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!service) return sendError(res, 404, 'Service not found');

    serviceModel.getOwnerId(serviceId, (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);
      if (ownerId !== req.user.id) return sendError(res, 403, 'Not authorized');

      availabilityModel.create(serviceId, dayOfWeek, startTime, endTime, (createErr, slot) => {
        if (createErr) return sendError(res, 500, 'Server error', createErr);
        res.json(slot);
      });
    });
  });
});

/** DELETE /api/availability/:slotId — remove an availability slot (service owner only). */
app.delete('/api/availability/:slotId', requireAuth, (req, res) => {
  const slotId = parseId(req, res, 'slotId'); if (slotId === null) return;

  availabilityModel.getById(slotId, (err, slot) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!slot) return sendError(res, 404, 'Slot not found');

    serviceModel.getOwnerId(slot.serviceId, (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);
      if (ownerId !== req.user.id) return sendError(res, 403, 'Not authorized');

      availabilityModel.delete(slotId, (deleteErr) => {
        if (deleteErr) return sendError(res, 500, 'Server error', deleteErr);
        res.json({ id: slotId });
      });
    });
  });
});

/** POST /api/bookings — create a booking for a service (validates availability and vacation status). */
app.post('/api/bookings', requireAuth, (req, res) => {
  const { serviceId, date, startTime, endTime } = req.body || {};

  if (!serviceId || !date || !startTime) {
    return sendError(res, 400, 'Date and time are required');
  }

  serviceModel.getByIdVisible(Number(serviceId), (serviceErr, service) => {
    if (serviceErr) return sendError(res, 500, 'Server error', serviceErr);
    if (!service) return sendError(res, 404, 'Service not found');

    if (service.pet && service.pet.vacationMode && service.pet.vacationUntil) {
      if (date <= service.pet.vacationUntil) {
        return sendError(
          res,
          400,
          `This pet is on vacation until ${service.pet.vacationUntil}`
        );
      }
    }

    serviceModel.getOwnerId(Number(serviceId), (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);

      if (ownerId === req.user.id) {
        return sendError(res, 400, 'You cannot book your own service');
      }

      // If the client omits endTime, derive it from startTime + service.duration.
      let finalEndTime = endTime;

      if (!finalEndTime) {
        const parts = String(startTime).split(':');
        if (parts.length < 2) {
          return sendError(res, 400, 'Invalid start time');
        }

        const startHour = Number(parts[0]);
        const startMinute = Number(parts[1]);

        if (Number.isNaN(startHour) || Number.isNaN(startMinute)) {
          return sendError(res, 400, 'Invalid start time');
        }

        const totalMinutes = startHour * 60 + startMinute + Number(service.duration || 0);
        const endHour = Math.floor(totalMinutes / 60);
        const endMinute = totalMinutes % 60;

        finalEndTime =
          String(endHour).padStart(2, '0') +
          ':' +
          String(endMinute).padStart(2, '0');
      }

      if (finalEndTime <= startTime) {
        return sendError(res, 400, 'End time must be after start time');
      }

      serviceModel.getRawById(Number(serviceId), (rawErr, rawService) => {
        if (rawErr) return sendError(res, 500, 'Server error', rawErr);
        if (!rawService || rawService.removed) return sendError(res, 404, 'Service not found');

        availabilityModel.isTimeAvailable(
          Number(serviceId),
          date,
          startTime,
          finalEndTime,
          (availErr, isAvailable) => {
            if (availErr) return sendError(res, 500, 'Server error', availErr);

            if (!isAvailable) {
              return sendError(
                res,
                400,
                "Selected time is not within this service's availability. Please choose another time."
              );
            }

            bookingModel.create(
              Number(serviceId),
              req.user.id,
              date,
              startTime,
              finalEndTime,
              (createErr, booking) => {
                if (createErr) return sendError(res, 500, 'Server error', createErr);
                res.json(booking);
              }
            );
          }
        );
      });
    });
  });
});

/** GET /api/bookings — list bookings for the authenticated user by role (customer or provider). */
app.get('/api/bookings', requireAuth, (req, res) => {
  const role = req.query.role;

  if (role === 'customer') {
    return bookingModel.getByCustomerId(req.user.id, (err, bookings) => {
      if (err) return sendError(res, 500, 'Server error', err);
      res.json(bookings);
    });
  }

  if (role === 'provider') {
    return bookingModel.getByProviderId(req.user.id, (err, bookings) => {
      if (err) return sendError(res, 500, 'Server error', err);
      res.json(bookings);
    });
  }

  sendError(res, 400, 'role must be customer or provider');
});

/** PUT /api/bookings/:id/accept — accept a pending booking (service owner only). */
app.put('/api/bookings/:id/accept', requireAuth, (req, res) => {
  const bookingId = parseId(req, res); if (bookingId === null) return;

  bookingModel.getRawById(bookingId, (err, booking) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!booking) return sendError(res, 404, 'Booking not found');

    serviceModel.getOwnerId(booking.service_id, (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);
      if (ownerId !== req.user.id) return sendError(res, 403, 'Not authorized');
      if (booking.status !== 'pending') return sendError(res, 400, 'Only pending bookings can be accepted');

      bookingModel.updateStatus(bookingId, 'accepted', (updateErr, updatedBooking) => {
        if (updateErr) return sendError(res, 500, 'Server error', updateErr);
        res.json(updatedBooking);
      });
    });
  });
});

/** PUT /api/bookings/:id/decline — decline a pending booking (service owner only). */
app.put('/api/bookings/:id/decline', requireAuth, (req, res) => {
  const bookingId = parseId(req, res); if (bookingId === null) return;

  bookingModel.getRawById(bookingId, (err, booking) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!booking) return sendError(res, 404, 'Booking not found');

    serviceModel.getOwnerId(booking.service_id, (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);
      if (ownerId !== req.user.id) return sendError(res, 403, 'Not authorized');
      if (booking.status !== 'pending') return sendError(res, 400, 'Only pending bookings can be declined');

      bookingModel.updateStatus(bookingId, 'declined', (updateErr, updatedBooking) => {
        if (updateErr) return sendError(res, 500, 'Server error', updateErr);
        res.json(updatedBooking);
      });
    });
  });
});

/** PUT /api/bookings/:id/complete — mark an accepted booking as completed (service owner only). */
app.put('/api/bookings/:id/complete', requireAuth, (req, res) => {
  const bookingId = parseId(req, res); if (bookingId === null) return;

  bookingModel.getRawById(bookingId, (err, booking) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!booking) return sendError(res, 404, 'Booking not found');

    serviceModel.getOwnerId(booking.service_id, (ownerErr, ownerId) => {
      if (ownerErr) return sendError(res, 500, 'Server error', ownerErr);
      if (ownerId !== req.user.id) return sendError(res, 403, 'Not authorized');
      if (booking.status !== 'accepted') return sendError(res, 400, 'Only accepted bookings can be completed');

      bookingModel.updateStatus(bookingId, 'completed', (updateErr, updatedBooking) => {
        if (updateErr) return sendError(res, 500, 'Server error', updateErr);
        res.json(updatedBooking);
      });
    });
  });
});

/** PUT /api/bookings/:id/cancel — cancel a pending or accepted booking (customer only). */
app.put('/api/bookings/:id/cancel', requireAuth, (req, res) => {
  const bookingId = parseId(req, res); if (bookingId === null) return;

  bookingModel.getRawById(bookingId, (err, booking) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!booking) return sendError(res, 404, 'Booking not found');
    if (booking.customer_id !== req.user.id) return sendError(res, 403, 'Not authorized');

    if (booking.status !== 'pending' && booking.status !== 'accepted') {
      return sendError(res, 400, 'This booking can no longer be cancelled');
    }

    bookingModel.updateStatus(bookingId, 'cancelled', (updateErr, updatedBooking) => {
      if (updateErr) return sendError(res, 500, 'Server error', updateErr);
      res.json(updatedBooking);
    });
  });
});

/** GET /api/services/:id/reviews — list all reviews for a service. */
app.get('/api/services/:id/reviews', (req, res) => {
  const serviceId = parseId(req, res); if (serviceId === null) return;
  reviewModel.getByServiceId(serviceId, (err, reviews) => {
    if (err) return sendError(res, 500, 'Server error', err);
    res.json(reviews);
  });
});

/** POST /api/reviews — submit a review for a completed booking (customer only, one per booking). */
app.post('/api/reviews', requireAuth, (req, res) => {
  const { bookingId, rating, comment } = req.body || {};
  const numericRating = Number(rating);

  if (!bookingId) {
    return sendError(res, 400, 'Booking id is required');
  }

  if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
    return sendError(res, 400, 'Rating must be 1-5');
  }

  bookingModel.getRawById(Number(bookingId), (err, booking) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!booking) return sendError(res, 404, 'Booking not found');
    if (booking.customer_id !== req.user.id) {
      return sendError(res, 403, 'Only the customer can leave a review');
    }
    if (booking.status !== 'completed') {
      return sendError(res, 400, 'Reviews are only allowed for completed bookings');
    }

    reviewModel.getByBookingId(Number(bookingId), (existingErr, existingReview) => {
      if (existingErr) return sendError(res, 500, 'Server error', existingErr);
      if (existingReview) {
        return sendError(res, 409, 'This booking has already been reviewed');
      }

      reviewModel.create(Number(bookingId), numericRating, comment || '', (createErr, review) => {
        if (createErr) return sendError(res, 500, 'Server error', createErr);
        res.status(201).json(review);
      });
    });
  });
});

/** GET /api/admin/services — list all services including soft-deleted ones (admin only). */
app.get('/api/admin/services', requireAuth, requireAdmin, (req, res) => {
  serviceModel.getAllForAdmin((err, services) => {
    if (err) return sendError(res, 500, 'Server error', err);
    res.json(services);
  });
});

/** GET /api/admin/users — list all users (admin only). */
app.get('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  userModel.getAll((err, users) => {
    if (err) return sendError(res, 500, 'Server error', err);
    res.json(users);
  });
});

/** DELETE /api/admin/services/:id — soft-delete any service (admin only). */
app.delete('/api/admin/services/:id', requireAuth, requireAdmin, (req, res) => {
  const serviceId = parseId(req, res); if (serviceId === null) return;

  serviceModel.getRawById(serviceId, (err, service) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!service) return sendError(res, 404, 'Service not found');

    serviceModel.softDelete(serviceId, (deleteErr) => {
      if (deleteErr) return sendError(res, 500, 'Server error', deleteErr);
      res.json({ id: serviceId });
    });
  });
});

/** PUT /api/admin/users/:id/suspend — suspend a user account (admin only). */
app.put('/api/admin/users/:id/suspend', requireAuth, requireAdmin, (req, res) => {
  const userId = parseId(req, res); if (userId === null) return;

  userModel.suspend(userId, (err, user) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!user) return sendError(res, 404, 'User not found');
    res.json(user);
  });
});

/** PUT /api/admin/users/:id/unsuspend — reinstate a suspended user account (admin only). */
app.put('/api/admin/users/:id/unsuspend', requireAuth, requireAdmin, (req, res) => {
  const userId = parseId(req, res); if (userId === null) return;

  userModel.unsuspend(userId, (err, user) => {
    if (err) return sendError(res, 500, 'Server error', err);
    if (!user) return sendError(res, 404, 'User not found');
    res.json(user);
  });
});

/** Catch-all for unmatched /api routes — returns 404. */
app.use('/api', (req, res) => {
  sendError(res, 404, 'API route not found');
});

/** Catch-all for unmatched non-API routes — serves the 404 page. */
app.use((req, res) => {
  res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html'));
});


/**
 * Global error-handling middleware. MUST be 4-arg for Express
 * to recognize it as an error handler. Catches anything thrown
 * synchronously by a route handler (or passed to `next(err)`)
 * — without this, Express's default handler returns the full
 * stack trace to the client.
 *
 * Honors `err.status` when present (body-parser emits these
 * for malformed-JSON 400s and oversize-body 413s) so we don't
 * collapse every middleware error into a generic 500.
 */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err.status) || 500;
  if (status >= 500) {
    console.error('[unhandled]', err.stack || err.message);
    return sendError(res, 500, 'Internal server error', err);
  }
  // 4xx from middleware — log a short line, return the actual message.
  console.warn(`[${status}]`, err.message);
  sendError(res, status, err.message || 'Bad request');
});


// Only bind a port when run directly (`node server.js`).
// `require('./server')` from tests gets the app object back
// without spawning a real HTTP listener — supertest dispatches
// requests through the app handler in-process.
if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`FurHire running on http://localhost:${PORT}`);
    console.log(`Serving frontend from: ${PUBLIC_DIR}`);
    console.log(`Google OAuth configured: ${googleOauthConfigured ? 'yes' : 'no'}`);
    if (DEMO_MODE_ENABLED) {
      console.warn('[demo] FURHIRE_DEMO_MODE=true — POST /auth/dev-login is mounted. NEVER set this in production.');
    }
  });

  // Graceful shutdown. Without this, Ctrl+C kills the process
  // mid-write and SQLite can be left with a stale journal file.
  // Order: stop accepting new connections, drain in-flight
  // requests, close the DB (which checkpoints the journal),
  // exit. Hard-exit after 10s if a connection won't drain.
  const db = require('./models/db');
  function shutdown(signal) {
    console.log(`\n${signal} received — shutting down gracefully`);
    server.close(() => {
      if (typeof db.close === 'function') {
        db.close((err) => {
          if (err) console.error('[db.close]', err.message);
          process.exit(0);
        });
      } else {
        process.exit(0);
      }
    });
    // Belt-and-suspenders: orchestrators send SIGKILL after
    // their grace period. Force-exit at 10s so we exit cleanly
    // before they pull the cord.
    setTimeout(() => {
      console.error('Forced shutdown after 10s grace period');
      process.exit(1);
    }, 10000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
}

module.exports = app;
// =========================================================
// FurHire — Demo-login page controller
// ---------------------------------------------------------
// Drives public/demo-login.html. Renders a 5-persona picker
// when the server reports FURHIRE_DEMO_MODE=true, otherwise
// shows a "demo mode is not enabled" notice. Clicking a
// persona POSTs /auth/dev-login, which sets the same
// furhire_session cookie the real OAuth callback would.
// =========================================================


/**
 * Static persona table. ids match the seed in SQL/create_data.sql;
 * landing pages mirror what each user actually does in the app
 * (providers go to their pets, customers go to the marketplace,
 * admin goes straight to the moderation console).
 */
const DEMO_USERS = [
  { id: 1, name: 'Alex Cruz',    role: 'Provider', detail: 'Owns Rex (Dog) — runs the trick show + school visit',  landing: '/pets.html' },
  { id: 2, name: 'Jamie Lee',    role: 'Customer', detail: 'Owns Biscuit (Cat) — has bookings on Luna and Kiwi', landing: '/index.html' },
  { id: 3, name: 'Morgan Patel', role: 'Provider', detail: 'Owns Luna (Dog) and Kiwi (Parrot, on vacation)',     landing: '/pets.html' },
  { id: 4, name: 'Taylor Kim',   role: 'Customer', detail: 'Has a pending Rex School Visit booking',             landing: '/index.html' },
  { id: 5, name: 'Admin',        role: 'Admin',    detail: 'is_admin=1 — can suspend users + remove services',   landing: '/admin.html' }
];


/**
 * Page entry point. Probes /api/_demo_mode to decide whether to
 * render the picker. We keep the picker hidden behind that probe
 * so the page is harmless if someone bookmarks it after the flag
 * is turned off.
 */
document.addEventListener('DOMContentLoaded', () => {
  fetch('/api/_demo_mode', { credentials: 'include' })
    .then((res) => res.json())
    .then((flag) => {
      if (flag && flag.enabled) {
        renderPicker();
      } else {
        document.getElementById('demo-disabled').style.display = '';
      }
    })
    .catch(() => {
      document.getElementById('demo-disabled').style.display = '';
    });
});


/**
 * Build the persona buttons and wire each one to a click handler
 * that POSTs to /auth/dev-login then redirects to the persona's
 * landing page.
 */
function renderPicker() {
  const host = document.getElementById('demo-picker');
  host.style.display = '';

  DEMO_USERS.forEach((user) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn block';
    btn.style.marginBottom = '12px';
    btn.style.justifyContent = 'flex-start';
    btn.style.textAlign = 'left';
    btn.innerHTML =
      '<strong>' + esc(user.name) + '</strong> · ' + esc(user.role) +
      '<br><span style="font-weight:normal;opacity:0.9;font-size:var(--text-sm)">' + esc(user.detail) + '</span>';
    btn.addEventListener('click', () => loginAs(user));
    host.appendChild(btn);
  });
}


/**
 * Hit POST /auth/dev-login and, on success, cache the user object
 * (so the navbar greeting works without a second roundtrip) and
 * redirect to the persona's landing page.
 *
 * @param {{id:number, landing:string}} user
 */
function loginAs(user) {
  const errEl = document.getElementById('demo-error');
  errEl.classList.remove('show');
  errEl.textContent = '';

  fetch('/auth/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ userId: user.id })
  })
    .then((res) => {
      if (!res.ok) return res.json().then((d) => { throw new Error(d.message || 'Login failed'); });
      return res.json();
    })
    .then((data) => {
      try {
        localStorage.setItem(window.FURHIRE_CONFIG.STORAGE.USER, JSON.stringify(data.user));
      } catch (_) { /* ignore localStorage failures — server cookie is the source of truth */ }
      window.location.href = user.landing;
    })
    .catch((err) => {
      errEl.textContent = err.message || 'Login failed.';
      errEl.classList.add('show');
    });
}

// =========================================================
// FurHire — Profile page
// ---------------------------------------------------------
// The only editable field is `name`. Email is displayed as
// read-only because it's owned by the Google identity that
// created the account. On save we also push the updated user
// into localStorage so the nav greeting ("Hi, Alex Cruz")
// refreshes without requiring a full reload.
// =========================================================


/**
 * Page entry point. Prefills the form from the cached session
 * user, validates the new name on submit, and pushes the
 * updated user back into localStorage so the nav greeting
 * refreshes immediately.
 *
 * Aborts early (auth redirect) if the user isn't signed in.
 */
document.addEventListener("DOMContentLoaded", function () {
  const user = requireAuth();
  if (!user) return;

  const form = document.getElementById("profile-form");
  prefillFromSession(form, user);
  bindSubmit(form);
});


/**
 * Populate the form's name + email inputs from the cached
 * session user object. Email is disabled so the value is
 * informational only.
 *
 * @param {HTMLFormElement} form
 * @param {object} user — cached session user
 */
function prefillFromSession(form, user) {
  form.name.value = user.name || "";
  document.getElementById("email").value = user.email || "";
}


/**
 * Wire the submit handler. Trims + validates name, calls the
 * API, and on success pushes the returned user back into
 * localStorage so the nav refreshes on the next page render.
 *
 * @param {HTMLFormElement} form
 */
function bindSubmit(form) {
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearInvalid(form);
    const name = form.name.value.trim();
    if (!name) {
      markInvalid(form.name.closest(".field"), "Name is required");
      return;
    }

    const unlock = lockSubmit(form, "Saving…");
    FurHireAPI.updateProfile({ name })
      .then(updated => {
        // Keep the cached session user in sync so the nav greeting
        // ("Hi, <name>") updates on the next page transition.
        setSession(updated);
        showFormSuccess(form, "Profile updated.");
        unlock();
      })
      .catch(err => {
        showFormError(form, err.message);
        unlock();
      });
  });
}

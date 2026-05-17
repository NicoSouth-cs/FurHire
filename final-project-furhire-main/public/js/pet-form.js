// =========================================================
// FurHire — Create / Edit pet form
// ---------------------------------------------------------
// Dual-purpose page. Presence of the `?id=<petId>` query param
// toggles between CREATE and EDIT mode:
//   - With id → prefill the form, PUT on save.
//   - Without → blank form, POST on save.
//
// Fields:
//   - name (required, ≤80 chars)
//   - species (required, ≤40 chars; backend title-cases for dedupe)
//   - description (optional, ≤2000 chars)
//   - vacationMode (boolean)
//   - vacationUntil (ISO date YYYY-MM-DD, required iff vacationMode)
// =========================================================


/**
 * Page entry point. Reads `?id` from the URL to decide between
 * create- and edit-mode, gathers form refs, prefills (in edit
 * mode), and wires the vacation-mode toggle + submit handler.
 *
 * Aborts early (auth redirect) if the user isn't signed in.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;

  const id        = qs("id");
  const isEdit    = !!id;
  const form      = document.getElementById("pet-form");
  const title     = document.getElementById("page-title");
  const submitBtn = document.getElementById("submit-btn");

  const inputs = {
    name:           document.getElementById("pet-name"),
    species:        document.getElementById("pet-species"),
    description:    document.getElementById("pet-description"),
    vacationMode:   document.getElementById("vacation-mode"),
    vacationUntil:  document.getElementById("vacation-until")
  };

  setPageTitle(title, submitBtn, isEdit);
  bindVacationToggle(inputs.vacationMode, inputs.vacationUntil);

  if (isEdit) {
    prefillFromApi(form, id, inputs);
  }

  bindSubmit(form, isEdit, id, inputs);
});


/**
 * Update the heading + submit button text to match the current
 * mode. Called once on page load; doesn't change after that.
 *
 * @param {HTMLElement} title — the <h1>
 * @param {HTMLButtonElement} submitBtn
 * @param {boolean} isEdit
 */
function setPageTitle(title, submitBtn, isEdit) {
  if (isEdit) {
    title.textContent = "Edit pet";
    submitBtn.textContent = "Save changes";
  } else {
    title.textContent = "Add a pet";
    submitBtn.textContent = "Save pet";
  }
}


/**
 * Wire the vacation checkbox so the date picker enables/clears
 * with it. Keeps the saved payload clean: when vacationMode is
 * off, vacationUntil is always blank.
 *
 * @param {HTMLInputElement} checkbox — vacation-mode checkbox
 * @param {HTMLInputElement} date     — vacation-until date input
 */
function bindVacationToggle(checkbox, date) {
  function sync() {
    date.disabled = !checkbox.checked;
    if (!checkbox.checked) date.value = "";
  }
  checkbox.addEventListener("change", sync);
  sync();
}


/**
 * Fetch the existing pet and populate the form fields. Surfaces
 * any API error in the form's error banner.
 *
 * @param {HTMLFormElement} form
 * @param {string} id — pet id from the URL
 * @param {object} inputs — { name, species, description, vacationMode, vacationUntil }
 */
function prefillFromApi(form, id, inputs) {
  FurHireAPI.getPet(id)
    .then(p => {
      inputs.name.value = p.name || "";
      inputs.species.value = p.species || "";
      inputs.description.value = p.description || "";
      inputs.vacationMode.checked = !!p.vacationMode;
      inputs.vacationUntil.value = p.vacationUntil || "";
      // Re-sync the date picker enabled state after the prefill.
      inputs.vacationUntil.disabled = !inputs.vacationMode.checked;
    })
    .catch(err => showFormError(form, err.message));
}


/**
 * Attach the submit handler. Validates required fields + the
 * vacation date conditional, calls create or update depending
 * on mode, then redirects to the pets list on success.
 *
 * @param {HTMLFormElement} form
 * @param {boolean} isEdit
 * @param {string|null} id
 * @param {object} inputs
 */
function bindSubmit(form, isEdit, id, inputs) {
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearInvalid(form);

    const name        = inputs.name.value.trim();
    const species     = inputs.species.value.trim();
    const description = inputs.description.value.trim();
    const vacationMode  = inputs.vacationMode.checked;
    const vacationUntil = vacationMode ? inputs.vacationUntil.value : null;

    // --- Field-level validation ---
    let bad = false;
    if (!name) {
      markInvalid(inputs.name.closest(".field"), "Name is required");
      bad = true;
    }
    if (!species) {
      markInvalid(inputs.species.closest(".field"), "Species is required");
      bad = true;
    }
    if (vacationMode && !vacationUntil) {
      markInvalid(inputs.vacationUntil.closest(".field"), "Pick a vacation end date");
      bad = true;
    }
    if (bad) return;

    const payload = { name, species, description, vacationMode, vacationUntil };
    const unlock = lockSubmit(form, "Saving…");

    const op = isEdit
      ? FurHireAPI.updatePet(id, payload)
      : FurHireAPI.createPet(payload);

    op.then(() => {
      toast("Pet saved", "success");
      // Brief delay so the toast is visible before the navigation.
      setTimeout(() => { window.location.href = "pets.html"; }, 400);
    }).catch(err => {
      showFormError(form, err.message);
      unlock();
    });
  });
}

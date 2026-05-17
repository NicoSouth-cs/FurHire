// =========================================================
// FurHire — Create / Edit service listing
// ---------------------------------------------------------
// Supports UC1: Create Service Listing (provider path). Like
// the pet form, this page is dual-purpose: with `?id=<svcId>`
// it edits an existing service, without an id it creates a new
// one. `?petId=<id>` is also supported to preselect a pet when
// arriving from the pets page's "+ New service" button.
// =========================================================


/**
 * Page entry point. Loads the user's pets to populate the
 * dropdown, prefills the form in edit mode, and wires the
 * submit handler.
 *
 * Aborts early (auth redirect) if the user isn't signed in.
 */
document.addEventListener("DOMContentLoaded", function () {
  if (!requireAuth()) return;

  const id           = qs("id");         // service id → edit mode
  const prefillPetId = qs("petId");      // optional preselect in create mode
  const form         = document.getElementById("service-form");
  const title        = document.getElementById("page-title");
  const petSelect    = form.pet;
  const isEdit       = !!id;

  loadPetsAndMaybePrefill(form, title, petSelect, id, prefillPetId, isEdit);
  bindSubmit(form, id, petSelect, isEdit);
});


/**
 * Fetch the user's pets and use them to populate the pet
 * dropdown. If they have no pets, surface an inline error
 * and disable submit (the API would 403 anyway; this is just
 * friendlier).
 *
 * In edit mode, also fetch the existing service and prefill
 * every field. The pet dropdown is locked because we never
 * let users move a service to a different pet — reviews and
 * bookings are anchored to the original pet.
 *
 * @param {HTMLFormElement} form
 * @param {HTMLElement} title
 * @param {HTMLSelectElement} petSelect
 * @param {string|null} id           — service id, edit mode
 * @param {string|null} prefillPetId — pet preselect, create mode
 * @param {boolean} isEdit
 */
function loadPetsAndMaybePrefill(form, title, petSelect, id, prefillPetId, isEdit) {
  FurHireAPI.listPets().then(pets => {
    if (!pets.length) {
      showFormError(form, "You need to create a pet profile before adding a service. Go to My Pets to add one.");
      form.querySelector("button[type=submit]").disabled = true;
      return;
    }
    petSelect.innerHTML = pets.map(p =>
      `<option value="${p.id}">${esc(p.name)} (${esc(p.species)})</option>`
    ).join("");
    if (prefillPetId) petSelect.value = prefillPetId;

    if (isEdit) {
      title.textContent = "Edit Service";
      FurHireAPI.getService(id).then(s => {
        form.title.value       = s.title;
        form.category.value    = s.category;
        form.description.value = s.description;
        form.price.value       = s.price;
        form.duration.value    = s.duration;
        if (s.petId) petSelect.value = s.petId;
        petSelect.disabled = true;
      }).catch(err => showFormError(form, err.message));
    } else {
      title.textContent = "Create Service Listing";
    }
  });
}


/**
 * Wire the submit handler. Validates required fields + numeric
 * positivity, calls create or update depending on mode, then
 * routes the user to the availability page (services need
 * availability to be bookable, so this is the natural next step).
 *
 * @param {HTMLFormElement} form
 * @param {string|null} id
 * @param {HTMLSelectElement} petSelect
 * @param {boolean} isEdit
 */
function bindSubmit(form, id, petSelect, isEdit) {
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearInvalid(form);

    const data = {
      petId:       petSelect.value,
      title:       form.title.value.trim(),
      category:    form.category.value.trim(),
      description: form.description.value.trim(),
      price:       Number(form.price.value),
      duration:    Number(form.duration.value)
    };

    // Client-side validation — mirrors the server's rules so the
    // user sees helpful inline errors instead of a generic toast.
    let bad = false;
    if (!data.title)       { markInvalid(form.title.closest(".field"),       "Title is required"); bad = true; }
    if (!data.category)    { markInvalid(form.category.closest(".field"),    "Category is required"); bad = true; }
    if (!data.description) { markInvalid(form.description.closest(".field"), "Description is required"); bad = true; }
    if (!data.price    || data.price    <= 0) { markInvalid(form.price.closest(".field"),    "Enter a positive price"); bad = true; }
    if (!data.duration || data.duration <= 0) { markInvalid(form.duration.closest(".field"), "Enter a positive duration"); bad = true; }
    if (bad) return;

    const unlock = lockSubmit(form, "Saving…");
    const op = isEdit
      ? FurHireAPI.updateService(id, data)
      : FurHireAPI.createService(data);

    op.then(saved => {
      toast("Service saved", "success");
      // After a create/edit we route the provider straight to the
      // availability page — services need availability to be bookable.
      setTimeout(() => {
        window.location.href = "availability.html?serviceId=" + (saved.id || id);
      }, 400);
    }).catch(err => {
      showFormError(form, err.message);
      unlock();
    });
  });
}

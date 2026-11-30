"use strict";
// r13 apply lane, salvaged from draft #707 (b-eu-boards): Recruitee's Dutch "E-mailadres" and the Latvian and Lithuanian contact
// labels map to the person's confirmed facts. In the r13 baseline strict run Recruitee asked the person for "E-mailadres" on 3 of
// its forms, a question their confirmed email answers. Anything that is not the person's own contact box still maps to none.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { factValue } = require("../workers/career-browser/ats-fill.cjs");

test("Dutch, Latvian and Lithuanian contact labels take the confirmed facts; someone else's or a honeypot's take none", () => {
  const f = { full_name: "Testy Example", email: "t@example.invalid", phone: "+1 555 0100" };
  assert.equal(factValue("E-mailadres *", f), f.email);
  assert.equal(factValue("E-mail adres", f), f.email);
  assert.equal(factValue("E-pasta adrese", f), f.email);
  assert.equal(factValue("El. pašto adresas", f), f.email);
  assert.equal(factValue("Vārds Uzvārds", f), f.full_name);
  assert.equal(factValue("Tālruņa numurs", f), f.phone);
  assert.equal(factValue("Telefono numeris", f), f.phone);
  assert.equal(factValue("Dirección de correo electrónico sin dominio", f), undefined);
  assert.equal(factValue("E-mailadres van je referentie", f), undefined);
  assert.equal(factValue("Telefoonnummer van je referentie", f), undefined);
});

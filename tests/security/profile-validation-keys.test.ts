// Covers: FR-43–FR-44 (UC10 profile validation/field keys) — validation keys

import { describe, it, expect } from "vitest";
import { profileSaveErrors } from "@/lib/profile-validation";

// Regression: Object.keys(errors).length was 2 even when validation passed,
// because profileSaveErrors returned explicit `undefined` keys. The save gate
// (`Object.keys(errors).length === 0`) therefore ALWAYS failed, blocking a
// fully-valid profile save with a bare "Please fix the highlighted fields".
describe("profileSaveErrors key contract", () => {
  it("returns a truly empty object (no keys) when validation passes", () => {
    const errors = profileSaveErrors("Runner Three T3", true);
    expect(Object.keys(errors)).toHaveLength(0);
    expect(errors).toEqual({}); // toEqual alone is NOT sufficient (ignores undefined)

    const withEmergency = profileSaveErrors("Runner Three T3", true, {
      emergency_contact_name: "Salmah binti Idris",
      emergency_contact_phone: "0123014567",
    });
    expect(Object.keys(withEmergency)).toHaveLength(0);
    expect(withEmergency).toEqual({});
  });

  it("returns real keys when validation fails", () => {
    expect(Object.keys(profileSaveErrors("", true))).toContain("full_name");
    expect(Object.keys(profileSaveErrors("Ok Name", false))).toContain("pdpa");
    const ecErrors = profileSaveErrors("Ok Name", true, {
      emergency_contact_name: "   ",
      emergency_contact_phone: "123",
    });
    expect(Object.keys(ecErrors)).toContain("emergency_contact_name");
    expect(Object.keys(ecErrors)).toContain("emergency_contact_phone");
    expect(Object.keys(ecErrors)).not.toContain("full_name");
    expect(Object.keys(ecErrors)).not.toContain("pdpa");
  });
});

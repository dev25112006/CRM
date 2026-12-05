import { describe, expect, it } from "vitest";
import { getRenewalAvailability } from "./subscription-renewal";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("subscription renewal availability", () => {
  const now = Date.parse("2026-12-05T12:00:00.000Z");

  it("allows renewal at the start of the final ten-day window", () => {
    expect(getRenewalAvailability(new Date(now + 10 * DAY_MS).toISOString(), now))
      .toEqual({ available: true, daysUntilAvailable: 0 });
  });

  it("reports how long remains before renewal becomes available", () => {
    expect(getRenewalAvailability(new Date(now + 19 * DAY_MS).toISOString(), now))
      .toEqual({ available: false, daysUntilAvailable: 9 });
  });

  it("does not allow renewal for an expired or missing subscription end date", () => {
    expect(getRenewalAvailability(new Date(now - 1).toISOString(), now))
      .toEqual({ available: false, daysUntilAvailable: null });
    expect(getRenewalAvailability(null, now))
      .toEqual({ available: false, daysUntilAvailable: null });
  });
});

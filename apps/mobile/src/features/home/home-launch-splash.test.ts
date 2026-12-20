import { expect, it } from "vite-plus/test";

import { pairingDestination, splashCanHide } from "./home-launch-splash";

const launched = {
  preferencesReady: true,
  shellCachesRead: true,
  homeRowsPending: false,
  waitEnded: false,
};

it.each([
  {
    name: "hides when the cached shells are read and no rows wait for layout",
    input: launched,
    hides: true,
  },
  {
    name: "stops waiting for rows at the limit",
    input: { ...launched, homeRowsPending: true, waitEnded: true },
    hides: true,
  },
])("the launch splash $name", ({ input, hides }) => {
  expect(splashCanHide(input)).toBe(hides);
});

it("returns to pairing after a late resume rejection or live removal once the last host leaves", () => {
  expect(pairingDestination("connecting", true, false)).toBeNull();
  expect(pairingDestination("revoked", true, true)).toBe("reset");

  expect(pairingDestination("connected", false, false)).toBeNull();
  expect(pairingDestination("revoked", false, true)).toBeNull();
  expect(pairingDestination("revoked", true, true)).toBe("reset");
  expect(pairingDestination("signed-out", false, true)).toBeNull();
  expect(pairingDestination("signed-out", true, true)).toBe("reset");
});

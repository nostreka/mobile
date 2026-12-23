import { describe, expect, it } from "vite-plus/test";
import {
  effectiveHiddenNavigationTabs,
  navigationCustomizationAvailable,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("offers threads and usage, also when pull requests or issues were open last", () => {
    for (const last of ["pullRequests", "issues", undefined]) {
      const hidden = effectiveHiddenNavigationTabs(undefined, "threads", last);
      expect(visibleNavigationTabs(["issues", "pullRequests"], hidden)).toEqual([
        "threads",
        "usage",
      ]);
    }
    expect(navigationCustomizationAvailable()).toBe(false);
  });
});

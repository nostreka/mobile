import { describe, expect, it } from "vite-plus/test";

import { PreviewTabId } from "@t3tools/contracts";

import { browserTabUrl, loopbackUrlForDevice } from "./browserTabs";

describe("loopbackUrlForDevice", () => {
  it("opens only the environment's loopback pages on this device", () => {
    expect(loopbackUrlForDevice("http://localhost:5173/app?x=1")).toBe(
      "http://localhost:5173/app?x=1",
    );
    expect(loopbackUrlForDevice("http://127.0.0.1:3000/")).toBe("http://127.0.0.1:3000/");
    expect(loopbackUrlForDevice("http://[::1]:3000/")).toBe("http://[::1]:3000/");
    // The unspecified address would name the phone's own interfaces.
    expect(loopbackUrlForDevice("http://0.0.0.0:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("http://[::]:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("https://example.com/")).toBeNull();
    expect(loopbackUrlForDevice("http://192.168.1.5:3000/")).toBeNull();
    expect(loopbackUrlForDevice("file:///tmp/a.html")).toBeNull();
    expect(loopbackUrlForDevice("")).toBeNull();
  });
});

it("prefers the live site over a stale thread and shows a private site only to its controller", () => {
  const tab = {
    threadId: "own",
    tabId: PreviewTabId.make("tab"),
    navStatus: { _tag: "Idle" },
    canGoBack: false,
    canGoForward: false,
    updatedAt: "",
  } as const;
  const holder = {
    canOperate: true,
    controller: "you",
    generation: 1,
    origin: "https://example.org",
  } as const;
  expect(browserTabUrl(tab, holder)).toBe("https://example.org");
  const listed = {
    ...tab,
    navStatus: { _tag: "Success", url: "https://old.example", title: "" },
  } as const;
  expect(browserTabUrl(listed, holder)).toBe("https://example.org");
  expect(browserTabUrl(listed, { ...holder, origin: "" })).toBe("");
  expect(browserTabUrl(listed, { ...holder, private: true })).toBe("https://example.org");
  expect(browserTabUrl(listed, { ...holder, private: true, controller: "another-viewer" })).toBe(
    "",
  );
  expect(browserTabUrl(listed)).toBe("https://old.example");
});

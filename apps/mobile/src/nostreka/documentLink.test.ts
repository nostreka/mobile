import { expect, it } from "vite-plus/test";
import { documentLink } from "./documentLink";

it("keeps the anchor of a document link", () => {
  expect(documentLink("../decisions.md#jedna-karta-%C5%BCycia", "plans/tabs.md")).toEqual({
    name: "decisions.md",
    anchor: "jedna-karta-życia",
  });
  expect(documentLink("notes.md?plain=1#a%b")).toEqual({ name: "notes.md", anchor: "a%b" });
  expect(documentLink("notes.md#")).toEqual({ name: "notes.md" });
  expect(documentLink("notes.md")).toEqual({ name: "notes.md" });
});

it("rejects links that leave the Space's folder", () => {
  expect(documentLink("../secret.md#a", "notes.md")).toBeNull();
  expect(documentLink("https://nostreka.dev/#a")).toBeNull();
  expect(documentLink("#a", "notes.md")).toBeNull();
});

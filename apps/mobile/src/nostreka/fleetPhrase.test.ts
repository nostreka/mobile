import { expect, it } from "vite-plus/test";
import { fillPhrase } from "./fleetPhrase";

const empty = ["", "", "", "", "", ""];
const whole = ["acid", "acorn", "acre", "acts", "afar", "affix"];

it("spreads a whole passphrase from any field and any format", () => {
  for (const text of [
    whole.join(" "),
    whole.map((word, i) => `${i + 1}. ${word}`).join("\n"),
    whole.join("-") + "\n",
  ]) {
    expect(fillPhrase(empty, 3, text)).toEqual(whole);
  }
});

it("keeps the other words when one is typed, corrected or erased", () => {
  expect(fillPhrase(whole, 2, "zebra ")).toEqual([
    "acid",
    "acorn",
    "zebra",
    "acts",
    "afar",
    "affix",
  ]);
  expect(fillPhrase(whole, 2, "")).toEqual(["acid", "acorn", "", "acts", "afar", "affix"]);
  expect(fillPhrase(empty, 4, "afar affix")).toEqual(["", "", "", "", "afar", "affix"]);
});

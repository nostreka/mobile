import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { getMessages, initializeGT, msg } from "gt-react-native/testing";
import { expect, it } from "vite-plus/test";

import folderNames from "./folderNames.en.json";
import en from "./translations/en.json";
import pl from "./translations/pl.json";

/** Messages that say "project" on purpose. */
const STAYS = new Set([
  // A project inside a Space.
  "07e744b954f70ee8",
  "3e26ad1f89086ce4",
  "96f7af84a1c5fd09",
  "e3969f228ab28c2b",
  "163f4428ce01220c",
  "24d45360c5287137",
  "857638f79cb52690",
  "d2c643ede3df5836",
  "1352c1b27aed8aa4",
  "3d037aa774fb408f",
  "ec8bdf68055eb21e",
  "3a63b9cf5cc13d86",
  "ffa4d32bc837e4c8",
  "32b9f52dad4aa807",
  "7573be1b1a512e11",
  "c3f232dde5df8094",
  "edfe3ec9056c7250",
  "531322c965624581",
  "2cfc6bde4b9ea928",
  "fe4c9101d2b3a47a",
  "21ec0391537d1a7b",
  "1e024f95dfb30d5d",
  // Projects of a Space, on a thread and on their own page.
  "1421952099ed8249",
  "0fb20a5b62bb82c6",
  "1b79264dae0c12a0",
  "14ba66c5d05e2964",
  "e7922a5155689ac4",
  "fb129515d25b877e",
  "f7a2b01338826710",
  "eed44c45de3877a1",
  "ab5c7305d263b1f0",
  "20516ad0fe4f633a",
  "6a27714f15151a74",
  "2b58410fc8dcdd53",
  "979547fd6c4962e0",
  "c649bac10354b354",
  "80f136d5abfb942d",
  "ad4de444e26b9760",
  "0056d55369b17fde",
  "c8b534678fd57b65",
  "6df768015a79947c",
  "cab32a588a4f0602",
  "3b1f4e9b6e8f79bd",
  // Saving a mail attachment to a project of a Space.
  "008a95c60c31885a",
  "78270e440f37141c",
  // What Tet gathers for a project of a Space.
  "65a5b1c5ea223f1d",
  "b1206c5998515882",
  "5b882b7b2a326a8e",
  "716dd468a1e2dc3e",
  "3caa3942f110a4da",
  "a72cf962bbde612e",
  "ffa63b78858e0fc5",
  "71663903138d3c4c",
  "6045e4453fd7886e",
  "bf7f85de6e18876e",
  // An open-source project on the licenses page.
  "3b9f6d1b64931317",
  "4fa0e35cea153c02",
  "df2361ee48971150",
  // Search keywords of Settings, never shown. Each page also has "folder".
  "820956969bef9b61",
  "b3fbb70881591bcc",
  "f415917ac79f4005",
  "dc845cca193227bc",
  "d6fd7f7303567e14",
  "4d9995da2f4bc2dc",
  "92d59673ade785d3",
  "5622387b1ada1068",
  "389e6062b31e2e28",
  "d9de4536f5f3e2f0",
  // "Link one to a Jira project". The rest of the message says folder.
  "020ad88a80ac8aa5",
  // Jira's own projects, which a folder is linked to.
  "a2e06a314ece9226",
  "bdbd6d9943ad7d01",
]);

/** A message's words, without the names of its values. */
function words(tree: unknown): string {
  if (typeof tree === "string") return tree;
  if (!Array.isArray(tree)) return "";
  const [, , branches] = tree;
  if (typeof branches === "object" && branches !== null && !Array.isArray(branches)) {
    return Object.values(branches).map(words).join(" ");
  }
  return tree
    .map((part) => (Array.isArray(part) && part.length === 1 ? "" : words(part)))
    .join(" ");
}

const keysSaying = (word: RegExp, catalog: Readonly<Record<string, unknown>>) =>
  Object.keys(catalog).filter((key) => !STAYS.has(key) && word.test(words(catalog[key])));

it("words every message about an engine project as a folder", () => {
  const shown: Record<string, unknown> = { ...en, ...folderNames };
  // After an upstream merge: reword these in folderNames.en.json, or list them in STAYS.
  expect(keysSaying(/project/i, shown)).toEqual([]);
  expect(keysSaying(/projek/i, pl)).toEqual([]);
  // The source text of these changed or went away, so the new words no longer show.
  expect(Object.keys(folderNames).filter((key) => !(key in en))).toEqual([]);
});

it("has no <T> that says project, since English cannot reword one", () => {
  const root = NodePath.resolve(import.meta.dirname, "..");
  const found = NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .flatMap((file) =>
      [
        ...NodeFS.readFileSync(NodePath.join(root, file), "utf8").matchAll(
          /<T(?: [^>]*)?>((?:(?!<\/T>)[\s\S])*)<\/T>/g,
        ),
      ]
        .filter(([, children]) =>
          /\bprojects?\b/i.test(children!.replaceAll(/<[^>]*>|\{[^}]*\}/g, "")),
        )
        .map(([, children]) => children),
    );
  expect(found).toEqual(["Project source"]);
});

it("shows the reworded English, and the source text of every other message", async () => {
  initializeGT({ defaultLocale: "en-US", locale: "en", translations: { en: folderNames } });
  const m = await getMessages();
  expect(m(msg("Add project"))).toBe("Add folder");
  expect(m(msg`Failed to remove "${{ project: "a" }}"`)).toBe('Failed to remove "a"');
  expect(m(msg({ context: "projects inside a Space" })`Projects`)).toBe("Projects");
});

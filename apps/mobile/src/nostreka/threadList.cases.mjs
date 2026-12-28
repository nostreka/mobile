// SPDX-License-Identifier: MPL-2.0
// The same threads give the same list on the web and on the phone: which ones are on it, their groups and their order.
// The phone keeps a copy of this file. `days` says how long ago the last message came, `chosen` which Spaces the filter names.
const spaces = [
  { id: "nostreka", name: "Nostreka" },
  { id: "app", name: "App", parentId: "nostreka" },
  { id: "infra", name: "Infra" },
  { id: "personal", name: "Personal" },
  { id: "old", name: "Old", archived: true },
];

export const CASES = [
  {
    name: "groups open threads by Space, with pinned ones above and single ones below",
    spaces,
    threads: [
      { id: "n-new", spaceId: "nostreka", days: 0.1 },
      { id: "p-new", spaceId: "personal", days: 0.2 },
      { id: "i-only", spaceId: "infra", days: 0.3 },
      { id: "n-asks", spaceId: "app", days: 3, waiting: true },
      { id: "p-old", spaceId: "personal", days: 4 },
      { id: "n-old", spaceId: "nostreka", days: 5 },
      { id: "pinned", spaceId: "infra", days: 7, pinned: true },
    ],
    list: {
      pinned: ["pinned"],
      groups: { nostreka: ["n-asks", "n-new", "n-old"], personal: ["p-new", "p-old"] },
      singles: ["i-only"],
    },
  },
  {
    name: "keeps single threads in the order of their Spaces, with waiting ones first",
    spaces,
    threads: [
      { id: "p", spaceId: "personal", days: 1 },
      { id: "i", spaceId: "infra", days: 2, waiting: true },
      { id: "n", spaceId: "nostreka", days: 3 },
    ],
    list: { pinned: [], groups: {}, singles: ["i", "n", "p"] },
  },
  {
    name: "leaves out settled threads until they work or wait again",
    spaces,
    threads: [
      { id: "open", spaceId: "personal", days: 1 },
      { id: "settled", spaceId: "personal", days: 0.1, settled: true },
      { id: "settled-unread", spaceId: "personal", days: 0.2, settled: true, unread: true },
      { id: "settled-pinned", spaceId: "personal", days: 0.3, settled: true, pinned: true },
      { id: "settled-works", spaceId: "personal", days: 0.4, settled: true, running: true },
      { id: "settled-asks", spaceId: "personal", days: 6, settled: true, waiting: true },
    ],
    list: { pinned: [], groups: {}, singles: ["settled-asks", "settled-works", "open"] },
  },
  {
    name: "leaves out Tet's helpers and what rests in an archived Space",
    spaces,
    threads: [
      { id: "helper", spaceId: "personal", days: 0.1, hidden: true },
      { id: "open", spaceId: "personal", days: 1 },
      { id: "filed", spaceId: "old", days: 0.2 },
      { id: "filed-unread", spaceId: "old", days: 0.3, unread: true },
    ],
    list: { pinned: [], groups: {}, singles: ["open", "filed-unread"] },
  },
  {
    name: "shows an archived Space that the filter names",
    spaces,
    chosen: ["old"],
    threads: [
      { id: "open", spaceId: "personal", days: 1 },
      { id: "filed", spaceId: "old", days: 2 },
      { id: "filed-settled", spaceId: "old", days: 0.2, settled: true },
    ],
    list: { pinned: [], groups: { old: ["filed"] }, singles: [] },
  },
  {
    name: "names the only Space in use, unless it is Personal",
    spaces,
    chosen: ["nostreka"],
    threads: [
      { id: "n", spaceId: "app", days: 2 },
      { id: "p", spaceId: "personal", days: 1 },
    ],
    list: { pinned: [], groups: { nostreka: ["n"] }, singles: [] },
  },
  {
    name: "has no headings for a person with one Space",
    spaces: [{ id: "personal", name: "Personal" }],
    threads: [
      { id: "a", spaceId: "personal", days: 1 },
      { id: "b", spaceId: "personal", days: 2, waiting: true },
      { id: "c", spaceId: "personal", days: 9, pinned: true },
    ],
    list: { pinned: ["c"], groups: {}, singles: ["b", "a"] },
  },
];

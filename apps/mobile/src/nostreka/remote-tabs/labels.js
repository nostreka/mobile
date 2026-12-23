// SPDX-License-Identifier: MPL-2.0
// The viewer cannot load the app's catalogs, so the app hands over the texts it needs.
let texts = {};
export const setLabels = (next) => {
  texts = next;
};
export const label = (key) => texts[key] ?? "";

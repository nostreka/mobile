// SPDX-License-Identifier: MPL-2.0
// Mobile stand-in for nostreka/remote-tabs@076f8ecfefcadb2bc3645e2a4d18deed280992e2 (remote_tabs/static/uploads.js).
// The phone cannot send files to a page yet. It says so and lets the person dismiss the page's request.
import { label } from "./labels.js";
import { $ } from "./surface.js";
import { exchange, interactive } from "./transport.js";

let picker = null;

function render() {
  $("upload").hidden = !picker;
  $("sent").hidden = $("amount").hidden = $("choose").hidden = true;
  $("uploading").textContent = label("files");
  $("forget").textContent = label("cancel");
}

// Every reply names the picker that is open, if any.
export function showPicker(next = null) {
  if (!interactive || next?.id === picker?.id) return;
  picker = next;
  render();
}

export function pageChanged() {}

/** The files on their way to the page, which are never any here. */
export const transfer = () => null;
export const failures = () => [];

export function acceptFiles(_locate, _report, refresh) {
  $("forget").onclick = () => {
    const q = { op: "upload", step: "cancel", picker: picker?.id };
    showPicker();
    exchange(q, false, () => true).then(refresh, refresh);
  };
}

// Runs inside the sandboxed frame that shows a Firefox tab, next to the Remote Tabs viewer.
// The app draws its own address bar and states, so this only passes them across the frame.
import "../../nostreka/remote-tabs/main.js";

import { label, setLabels } from "../../nostreka/remote-tabs/labels.js";
import type { GeckoFrameCommand, GeckoFrameState } from "./gecko-pane.browser";

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const shown = (id: string) => !element(id).hidden;

// The viewer reconnects by itself for a few seconds before it gives up.
const RECONNECT_MS = 6_000;
let givingUp: ReturnType<typeof setTimeout> | undefined;
let gaveUp = false;
const failed = () => {
  if (!shown("retry")) {
    clearTimeout(givingUp);
    givingUp = undefined;
    gaveUp = false;
  } else {
    givingUp ??= setTimeout(() => {
      gaveUp = true;
      report();
    }, RECONNECT_MS);
  }
  return gaveUp;
};

let reported = "";
function report() {
  const lost = failed();
  const state: GeckoFrameState = {
    type: "remote-tabs-state",
    phase:
      document.body.dataset.ready === "true"
        ? "ready"
        : lost
          ? "failed"
          : shown("retry") || shown("progress")
            ? "loading"
            : "empty",
    refused: element("status").classList.contains("warn"),
    // The viewer's other messages are not in the app's language.
    ...(element("status").textContent === label("private") ? { detail: label("private") } : {}),
  };
  const next = JSON.stringify(state);
  if (next === reported) return;
  reported = next;
  window.parent.postMessage(state, "*");
}
new MutationObserver(report).observe(document.body, {
  subtree: true,
  attributes: true,
  attributeFilter: ["hidden", "class", "data-ready"],
});
report();

// Under this phone's control the page takes the size of the screen. Otherwise it keeps the size
// that somebody else gave it, often 1280 px. In portrait such a page fills the height and scrolls
// sideways, because fitting its width would make text and links too small to use. The keyboard
// takes much more height than the app's own bars, and it must not zoom the field it opened for.
let screen = { width: 0, height: 0 };
const fit = () => {
  if (window.innerWidth !== screen.width || window.innerHeight > 0.75 * screen.height) {
    screen = { width: window.innerWidth, height: window.innerHeight };
  }
  const { width, height } = screen;
  const { style } = document.documentElement;
  const full = height * (Number(style.getPropertyValue("--ratio")) || 1.6);
  const page = width < height ? Math.max(width, full) : Math.min(width, full);
  const fits = Math.abs(Number.parseFloat(style.getPropertyValue("--w")) - width) < 1;
  // Rounding in Firefox leaves a page of this very screen a fraction off.
  const value = `${fits || Math.abs(page - width) < 4 ? width : page}px`;
  if (style.getPropertyValue("--page-width") !== value) style.setProperty("--page-width", value);
};
fit();
new MutationObserver(fit).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["style"],
});
window.addEventListener("resize", () => {
  fit();
  const field = document.getElementById("edit")?.getBoundingClientRect();
  if (field && field.bottom > window.innerHeight) {
    window.scrollBy(0, field.bottom - window.innerHeight + 24);
  }
});

window.addEventListener("message", (event: MessageEvent<GeckoFrameCommand>) => {
  if (event.source !== window.parent) return;
  if (event.data?.type === "remote-tabs-labels") {
    element("view").setAttribute("aria-label", event.data.page);
    element("projection").setAttribute("aria-label", event.data.page);
    element("upload").setAttribute("aria-label", event.data.page);
    document.documentElement.lang = event.data.texts.language ?? "";
    setLabels(event.data.texts);
    element("answer").setAttribute("aria-label", event.data.texts.answer ?? "");
    return;
  }
  if (event.data?.type !== "remote-tabs-command") return;
  const { command } = event.data;
  if (command.type === "navigate") {
    element<HTMLInputElement>("url").value = command.url;
    element("open").click();
  } else if (command.type === "reload") element("reload").click();
  else element(command.delta < 0 ? "back" : "forward").click();
});

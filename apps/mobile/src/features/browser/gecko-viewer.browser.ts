// Runs inside the sandboxed frame that shows a Firefox tab, next to the Remote Tabs viewer.
// The app draws its own address bar and states, so this only passes them across the frame.
import "../../nostreka/remote-tabs/main.js";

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

// Firefox lays the page out at 1280 px. In portrait the page fills the height and scrolls
// sideways, because fitting its width would make text and links too small to use. Only a turn of
// the phone changes the size: the keyboard must not zoom the field it opened for.
let width = 0;
const fit = () => {
  if (window.innerWidth === width) return;
  width = window.innerWidth;
  const full = window.innerHeight * 1.6;
  const page = width < window.innerHeight ? Math.max(width, full) : Math.min(width, full);
  document.documentElement.style.setProperty("--page-width", `${page}px`);
};
fit();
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
    document.body.dataset.fieldLabel = event.data.field;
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

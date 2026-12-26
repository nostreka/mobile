// SPDX-License-Identifier: MPL-2.0
// Vendored from nostreka/remote-tabs@1625ef3d92391c755b045cfc051116ed36557a4a (remote_tabs/static/question.js).
// Mobile adaptation: the texts come from the app in its language, and the note about a blocked window is left out.
// The page stands still until somebody answers its alert, confirm, prompt or
// leave question. Watchers see the same card without the buttons.
import { $, view } from "./surface.js";
import { interactive } from "./transport.js";
import { label } from "./labels.js";

const card = $("question"),
  text = $("answer");
let current, send;

export function showQuestion(question, reply) {
  send = reply;
  if (question?.id === current?.id) return;
  const focused = card.contains(document.activeElement);
  current = question;
  card.hidden = !question;
  view.inert = !interactive || !!question;
  if (!question) {
    if (focused) view.focus({ preventScroll: true });
    return;
  }
  const { type, origin, message, value } = question;
  const leaving = type === "beforeunload";
  $("asker").textContent = leaving
    ? label("leaveQuestion")
    : origin
      ? new URL(origin).host
      : label("page");
  $("asked").textContent = leaving ? label("leaveHint") : message;
  text.hidden = type !== "prompt" || !interactive;
  text.value = value || "";
  $("decline").textContent = label(leaving ? "stay" : "cancel");
  $("decline").hidden = type === "alert";
  $("accept").textContent = leaving ? label("leave") : label("ok");
  $("replies").hidden = !interactive;
  $("waits").textContent = label("waits");
  $("waits").hidden = interactive;
  if (interactive && document.hasFocus()) {
    const target = type === "prompt" ? text : $("accept");
    target.focus({ preventScroll: true });
    if (type === "prompt") text.select();
  }
}

function answer(accept) {
  if (!current || !interactive) return;
  const { id, type } = current;
  const reply = {
    op: "dialog",
    id,
    accept,
    ...(type === "prompt" && accept && { text: text.value }),
  };
  const deliver = send;
  showQuestion(undefined, send);
  deliver(reply, accept && type === "beforeunload");
}
$("accept").onclick = () => answer(true);
$("decline").onclick = () => answer(false);
card.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") answer(false);
  else if (e.key === "Enter" && e.target === text) answer(true);
  else return;
  e.preventDefault();
};

// A restart of Browser brought the page back without everything it held.
const lost = $("lost");
let missing;
export function showLost(what) {
  if (!what || what.since === missing) return;
  missing = what.since;
  const gone = { text: label("lostText"), private: label("lostPrivate") };
  lost.querySelector("p").textContent = gone[what.what] ?? label("lostPage");
  $("noted").textContent = label("ok");
  lost.hidden = false;
}
$("noted").onclick = () => {
  lost.hidden = true;
};

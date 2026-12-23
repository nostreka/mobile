// SPDX-License-Identifier: MPL-2.0
// Vendored from nostreka/remote-tabs@32b7ffb146e0ead529f3bc3e910078e736e2dd15 (remote_tabs/static/grab.js).
import { $, place } from "./surface.js";
import { exchange } from "./transport.js";

// A resting pointer says this often that the button is still down. The page
// lets go by itself after three seconds without a word.
const BEAT = 1000;
// Moves on their way at once. Nostreka's clients allow ten commands per view,
// and four of them wait for pictures.
const FLYING = 4;
// The worker takes this many points besides the newest one.
const TRAIL = 32;

// One drag in the page. Moves leave with every display frame and never wait
// for the answer to the press or for a picture.
export class Grab {
  constructor(surface, start, end, holds, show) {
    Object.assign(this, { surface, show, at: end, path: [], flying: 0 });
    this.id = 1 + crypto.getRandomValues(new Uint32Array(1))[0];
    const { x, v, y } = start;
    this.answer = this.send("start", { x, v, y, endX: end.x, endY: end.v });
    // Whatever drops the gesture in this window also ends it in the page.
    this.beat = setInterval(() => {
      if (!holds()) this.cancel();
      else if (performance.now() - this.sent >= BEAT) this.flush();
    }, 200);
  }
  async send(step, more) {
    this.sent = performance.now();
    const q = { op: "grab", step, hold: this.id, rev: this.surface.rev, ...more };
    return (await exchange(q, $("delay").checked, () => true)).r;
  }
  move(point) {
    if (point.x === this.at.x && point.v === this.at.v) return;
    this.at = point;
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      this.path.push(this.at);
      if (this.flying < FLYING) this.flush();
    });
  }
  // A page that draws a line needs the points between two moves as well.
  take() {
    const path = this.path.splice(0).map(({ x, v }) => [x, v]);
    if (String(path.at(-1)) === String([this.at.x, this.at.v])) path.pop();
    return { ...this.at, path: path.slice(-TRAIL) };
  }
  flush() {
    this.flying++;
    this.send("move", this.take())
      .then(this.show, () => {})
      .finally(() => {
        this.flying--;
        if (this.path.length && !this.over) this.flush();
      });
  }
  stop() {
    this.over = true;
    clearInterval(this.beat);
    cancelAnimationFrame(this.frame);
  }
  end(point) {
    this.at = point;
    this.stop();
    return this.send("end", this.take());
  }
  cancel() {
    this.stop();
    this.send("cancel").catch(() => {});
  }
}

// A touch screen decides before the finger moves whether it scrolls. Let it
// leave the drags alone that the page takes itself.
let shown = "";
export function touchAreas(scene) {
  const areas = JSON.stringify([scene.y, scene.drags]);
  if (areas === shown) return;
  shown = areas;
  $("fingers").replaceChildren(
    ...(scene.drags || []).map(([x, v, w, h, ways]) => {
      const area = document.createElement("i");
      place(area, x, scene.y + v, w, h);
      area.style.touchAction = ["", "pan-y", "pan-x", "none"][ways];
      return area;
    }),
  );
}

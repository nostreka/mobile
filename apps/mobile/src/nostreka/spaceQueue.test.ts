import { expect, it } from "vite-plus/test";
import { isPostponed, nextInQueue, questionOf, queueOf } from "./spaceQueue";
import type { BoardTask } from "./taskBoard";

const task = (ref: string, over: Partial<BoardTask> = {}): BoardTask => ({
  project: "p",
  ref,
  uid: ref,
  title: ref,
  stage: "decide",
  asked: `q-${ref}`,
  updatedAt: `2026-01-0${ref}T10:00:00Z`,
  ...over,
});

it("goes past what the person put off, and brings it back with a new question", () => {
  const queue = queueOf(
    [task("3"), task("1"), task("2"), task("4", { stage: "accept" })],
    "decide",
  );
  expect(queue.map(({ ref }) => ref)).toEqual(["1", "2", "3"]);
  const later = new Map([["p/2", "q-2"]]);
  expect(nextInQueue(queue, "p/1", later)?.ref).toBe("3");
  expect(nextInQueue(queue, "p/3", later)?.ref).toBe("1");
  expect(nextInQueue([queue[0]!], "p/1", later)).toBeUndefined();
  expect(isPostponed(task("2", { asked: "newer" }), later)).toBe(false);
});

it("sets the question apart and loses none of the words around it", () => {
  expect(
    questionOf({
      text: "Od 25 grudnia działa alpha.110. Czy zostawić to tak? Czy zmienić?",
      next: "Polecam zostawić.",
    }),
  ).toEqual({
    before: "Od 25 grudnia działa alpha.110.",
    question: "Czy zostawić to tak? Czy zmienić?",
    after: "Polecam zostawić.",
  });
  expect(
    questionOf({
      text: "Czemu tak? Bo https://a.b/?c=1 wygasł.",
      next: "Czy odnowić? Polecam tak.",
    }),
  ).toEqual({
    before: "Czemu tak? Bo https://a.b/?c=1 wygasł.",
    question: "Czy odnowić?",
    after: "Polecam tak.",
  });
  expect(questionOf({ text: "Jest gotowe.", next: "Wybierz kolor." })).toEqual({
    before: "Jest gotowe.",
    question: "Wybierz kolor.",
    after: "",
  });
});

import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import { expect, it } from "vite-plus/test";
import {
  answersOf,
  decisionsOutsideBoard,
  isPostponed,
  nextInQueue,
  questionChoices,
  questionOf,
  queueOf,
  taskItem,
} from "./spaceQueue";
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

it("keeps every decision that the board does not show, without duplicating its queue", () => {
  const asked = { spaceId: "p", issue: "1" };
  const answered = { spaceId: "p", issue: "2" };
  const closing = { spaceId: "p", issue: "3" };
  const archived = { spaceId: "archive", issue: "1", accept: true };
  const decisions = [asked, answered, closing, archived];
  const board = {
    projects: [{ id: "p", name: "Project" }],
    partial: false,
    tasks: [task("1"), task("2", { stage: "answered" }), task("3", { stage: "working" })],
  };
  expect(decisionsOutsideBoard(decisions, undefined)).toEqual(decisions);
  expect(decisionsOutsideBoard(decisions, board)).toEqual([closing, archived]);
});

it("goes past what the person put off, and brings it back with a new question", () => {
  const queue = queueOf(
    [task("3"), task("1"), task("2"), task("4", { stage: "accept" })],
    "decide",
  );
  expect(queue.map(({ key }) => key)).toEqual(["p/1", "p/2", "p/3"]);
  const later = new Map([["p/2", "q-2"]]);
  expect(nextInQueue(queue, "p/1", later)?.key).toBe("p/3");
  expect(nextInQueue(queue, "p/3", later)?.key).toBe("p/1");
  expect(nextInQueue([queue[0]!], "p/1", later)).toBeUndefined();
  expect(isPostponed(taskItem(task("2", { asked: "newer" })), later)).toBe(false);
});

it("sends an option exactly as offered, and as words once there is a note", () => {
  const question: ThreadUserInputQuestion = {
    id: "q",
    header: "Question",
    question: "Ship it?",
    options: [
      { label: "Yes (Recommended)", description: "Now" },
      { label: "No", description: "" },
    ],
    multiSelect: false,
  };
  expect(questionChoices(question)[0]).toMatchObject({
    label: "Yes",
    value: "Yes (Recommended)",
    recommended: true,
  });
  const yes = { selectedOptionValues: ["Yes (Recommended)"] };
  const noted = { ...yes, customAnswer: "Not at night." };
  expect(answersOf([question], { q: yes })).toEqual({ q: "Yes (Recommended)" });
  expect(answersOf([question], { q: noted })).toEqual({ q: "Yes (Recommended)\nNot at night." });
  expect(answersOf([{ ...question, allowCustomAnswer: false }], { q: noted })).toEqual({
    q: "Yes (Recommended)",
  });
  const several = { ...question, id: "s", multiSelect: true };
  const both = { selectedOptionValues: ["Yes (Recommended)", "No"] };
  expect(answersOf([question, several], { q: yes, s: both })).toEqual({
    q: "Yes (Recommended)",
    s: ["Yes (Recommended)", "No"],
  });
  expect(answersOf([question, several], { s: both })).toBeNull();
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

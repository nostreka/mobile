import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { useReviewRefresh } from "./useReviewRefresh";

it("keeps the Review spinner active through a slow pull but ignores background fetches", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  let response = Promise.withResolvers<string>();
  const query = Atom.make(
    Effect.tryPromise({
      try: () => response.promise,
      catch: (cause) => ({ _tag: "RefreshFailed" as const, cause }),
    }),
  );
  let current: ReturnType<typeof useReviewRefresh>;
  function Probe() {
    useAtomValue(query);
    const refresh = useReviewRefresh(
      "working-tree",
      {
        "working-tree": query,
        "branch-range": null,
        turn: null,
        commits: null,
      },
      null,
      () => {},
    );
    useLayoutEffect(() => {
      current = refresh;
    });
    return null;
  }
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <Probe />
      </RegistryContext.Provider>,
    ),
  );
  expect(registry.get(query).waiting).toBe(true);
  expect(current!.isPullRefreshing).toBe(false);
  await act(async () => response.resolve("initial"));

  for (const fail of [false, true]) {
    response = Promise.withResolvers<string>();
    let done: Promise<void>;
    await act(async () => {
      done = current.refreshSelectedSection();
    });
    expect(registry.get(query).waiting).toBe(true);
    expect(current!.isPullRefreshing).toBe(true);
    await act(async () => {
      if (fail) response.reject(new Error("disconnected"));
      else response.resolve("updated");
      await done;
    });
    expect(current!.isPullRefreshing).toBe(false);
  }

  response = Promise.withResolvers<string>();
  act(() => registry.refresh(query));
  expect(registry.get(query).waiting).toBe(true);
  expect(current!.isPullRefreshing).toBe(false);
  await act(async () => response.resolve("background"));
});

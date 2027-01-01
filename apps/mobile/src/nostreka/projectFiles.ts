import { mergeHits, type FileHit, type SearchPage } from "./fileSearch";
import { entryItemId, entryPath } from "./spaceCollection";
import { nostrekaTetClient as tet } from "./tetClient";

export async function readProjectFiles(
  spaceId: string,
  pins: readonly string[],
  signal: AbortSignal,
) {
  const wanted = new Set(pins);
  const hits: FileHit[] = [];
  let incomplete = false;
  let offset: number | null = 0;
  let query = "";
  do {
    const page: SearchPage = await tet.call(
      "fileSearch",
      spaceId,
      { query, limit: 100, offset },
      signal,
    );
    incomplete ||= page.incomplete;
    for (const hit of page.items) {
      if (hit.kind !== "file" || (hit.collection !== "folder" && hit.collection !== "delivery"))
        continue;
      if (query && hit.path !== "status.md") continue;
      hits.push(hit);
      if (hit.itemId) wanted.delete(hit.itemId);
    }
    offset = page.nextOffset;
    if (offset !== null && !wanted.size && hits.length >= 6) {
      if (hits.some((hit) => hit.path === "status.md")) break;
      // Avoid reading the entire folder tree page by page just to find an older status.
      if (!query) {
        query = "status.md";
        offset = 0;
      }
    }
  } while (offset !== null);
  const files = mergeHits([], hits).sort((a, b) => b.at - a.at);
  const byId = new Map(files.map((file) => [entryItemId(file), file]));
  const first = pins.flatMap((id) => byId.get(id) ?? []);
  const recent = files
    .filter((file) => !first.includes(file))
    .slice(0, Math.max(3, 6 - first.length));
  return {
    items: [...first, ...recent],
    status: files.find((file) => entryPath(file) === "status.md"),
    latest: files.find((file) => entryPath(file) !== "status.md"),
    incomplete,
    /** Deleted since they were pinned. An incomplete search cannot tell. */
    gone: incomplete ? [] : pins.filter((id) => !byId.has(id)),
  };
}

/**
 * The Space document a relative link names, or null when it leaves the Space's folder or is not a
 * relative link. Follows `documentLink` in nostreka/nostreka's client/view/space-path.js.
 */
export function documentLink(href: string, from = ""): string | null {
  const parts = from.split("/").slice(0, -1);
  const path = href.split(/[?#]/)[0]!;
  try {
    for (const raw of path.split("/")) {
      const name = decodeURIComponent(raw);
      if (!name || /[/\\:\p{Cc}]/u.test(name)) return null;
      if (name === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else if (name !== ".") parts.push(name);
    }
  } catch {
    return null;
  }
  return /(?:^|\/)\.{1,2}$/.test(path) || !parts.length ? null : parts.join("/");
}

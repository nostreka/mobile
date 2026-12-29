export interface DocumentTarget {
  readonly name: string;
  /** The heading or decision after `#`. */
  readonly anchor?: string;
}

function decodeAnchor(anchor: string): string {
  try {
    return decodeURIComponent(anchor);
  } catch {
    return anchor;
  }
}

/**
 * The Space document a relative link names, or null when it leaves the Space's folder or is not a
 * relative link. Follows `documentLink` in nostreka/nostreka's client/view/space-path.js.
 */
export function documentLink(href: string, from = ""): DocumentTarget | null {
  const parts = from.split("/").slice(0, -1);
  const [address = "", ...hash] = href.split("#");
  const path = address.split("?")[0]!;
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
  if (/(?:^|\/)\.{1,2}$/.test(path) || !parts.length) return null;
  const anchor = decodeAnchor(hash.join("#"));
  return { name: parts.join("/"), ...(anchor ? { anchor } : {}) };
}

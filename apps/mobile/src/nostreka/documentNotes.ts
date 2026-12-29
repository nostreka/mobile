// Adapted from nostreka/nostreka@1d150b61739f4b481a9eb938c0f96a7c9ca74a1c shared/document-notes.mjs
import type { RootContent } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { splitLeadingBom } from "../lib/markdownDocument";

type CheckSection = "result" | "uncertain" | "steps" | "sources" | "versions";

export type CheckNote = { readonly result: string } & {
  readonly [section in Exclude<CheckSection, "result">]: string | null;
};

export interface SourcesNote {
  readonly markdown: string;
  readonly count: number;
}

export type DocumentSegment =
  | { readonly kind: "markdown"; readonly offset: number; readonly markdown: string }
  | { readonly kind: "check"; readonly offset: number; readonly check: CheckNote }
  | { readonly kind: "sources"; readonly offset: number; readonly sources: SourcesNote };

const CHECK_LABELS = new Map<string, CheckSection>([
  ["uncertain", "uncertain"],
  ["niepewne", "uncertain"],
  ["steps", "steps"],
  ["przebieg", "steps"],
  ["sources", "sources"],
  ["źródła", "sources"],
  ["zrodla", "sources"],
  ["versions", "versions"],
  ["wersje", "versions"],
]);

const LABEL_LINE = /^([A-Za-zĄąĆćĘęŁłŃńÓóŚśŹźŻż]+)\s*:\s*(.*)$/;
const NOTE_FENCE = /^ {0,3}(?:`{3,}|~{3,})[ \t]*(?:check|sources)\b/im;

/** The parts of a `check` block, or null without a result, when it stays an ordinary code block. */
export function parseCheckBlock(raw: string): CheckNote | null {
  const sections: Record<CheckSection, string[]> = {
    result: [],
    uncertain: [],
    steps: [],
    sources: [],
    versions: [],
  };
  let current: CheckSection = "result";
  for (const line of raw.replace(/\r\n?/g, "\n").split("\n")) {
    const match = LABEL_LINE.exec(line.trim());
    const section = match && CHECK_LABELS.get(match[1]!.toLowerCase());
    if (section) {
      current = section;
      const rest = match[2]!.trim();
      if (rest) sections[current].push(rest);
    } else sections[current].push(line);
  }
  const text = (section: CheckSection) => sections[section].join("\n").trim();
  const result = text("result");
  if (!result) return null;
  return {
    result,
    uncertain: text("uncertain") || null,
    steps: text("steps") || null,
    sources: text("sources") || null,
    versions: text("versions") || null,
  };
}

/** The list in a `sources` block and how many sources it names, or null when it is empty. */
export function parseSourcesBlock(raw: string): SourcesNote | null {
  const markdown = raw.replace(/\r\n?/g, "\n").trim();
  if (!markdown) return null;
  const listed = markdown.split("\n").filter((line) => /^(?:[-*+]|\d+[.)])\s+\S/.test(line)).length;
  const count = listed || markdown.split(/\n\s*\n/).filter((part) => part.trim()).length;
  return { markdown, count };
}

const parser = unified().use(remarkParse);

/**
 * Splits top-level `check` and `sources` blocks out of a document. Each Markdown part also gets
 * the document's link definitions, since a reference may be defined in another part.
 */
export function splitDocumentNotes(markdown: string): readonly DocumentSegment[] {
  const whole: DocumentSegment[] = [{ kind: "markdown", offset: 0, markdown }];
  // Offsets from remark index the text after a BOM.
  const [, source] = splitLeadingBom(markdown);
  if (!NOTE_FENCE.test(source)) return whole;

  const definitions: string[] = [];
  const collectDefinitions = (node: RootContent) => {
    if (node.type === "definition" && node.position)
      definitions.push(source.slice(node.position.start.offset, node.position.end.offset));
    else if ("children" in node) node.children.forEach(collectDefinitions);
  };
  const { children } = parser.parse(source);
  children.forEach(collectDefinitions);
  const references = definitions.length ? `\n\n${definitions.join("\n")}\n` : "";

  const segments: DocumentSegment[] = [];
  let cursor = 0;
  let hasText = false;
  const addMarkdown = (end: number) => {
    if (hasText)
      segments.push({
        kind: "markdown",
        offset: cursor,
        markdown: source.slice(cursor, end) + references,
      });
    hasText = false;
  };
  for (const node of children) {
    const language = node.type === "code" ? node.lang?.toLowerCase() : undefined;
    const check = node.type === "code" && language === "check" ? parseCheckBlock(node.value) : null;
    const sources =
      node.type === "code" && language === "sources" ? parseSourcesBlock(node.value) : null;
    const offset = node.position?.start.offset;
    const end = node.position?.end.offset;
    if ((!check && !sources) || offset === undefined || end === undefined) {
      if (node.type !== "definition") hasText = true;
      continue;
    }
    addMarkdown(offset);
    if (check) segments.push({ kind: "check", offset, check });
    else if (sources) segments.push({ kind: "sources", offset, sources });
    cursor = end;
  }
  if (cursor === 0) return whole;
  addMarkdown(source.length);
  return segments;
}

import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

/** Source ranges of code spans and of fenced and indented code blocks, in order. */
export function markdownCodeRanges(markdown: string) {
  const ranges: Array<{ readonly start: number; readonly end: number }> = [];
  // Remark omits the leading BOM from its offsets.
  const bom = markdown.startsWith("\uFEFF") ? 1 : 0;
  const visit = (node: Nodes) => {
    if (node.type === "code" || node.type === "inlineCode") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) {
        ranges.push({ start: start + bom, end: end + bom });
      }
    } else if ("children" in node) {
      for (const child of node.children) visit(child);
    }
  };
  visit(parser.parse(markdown));
  return ranges;
}

import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { build } from "vite-plus";

const mobileRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");

async function bundle(feature: string, stem: string, name: string) {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      target: "es2022",
      minify: true,
      lib: {
        entry: NodePath.join(mobileRoot, "src/features", feature, `${stem}.browser.ts`),
        name,
        formats: ["iife"],
      },
    },
  });
  const bundles = Array.isArray(result) ? result : [result];
  const chunk = bundles
    .flatMap((bundle) => ("output" in bundle ? bundle.output : []))
    .find((output) => output.type === "chunk");
  if (!chunk) throw new Error(`${stem} build did not emit a script.`);
  return chunk.code;
}

async function writeModule(stem: string, contents: string) {
  const root = NodePath.join(mobileRoot, ".generated", stem);
  await NodeFSP.mkdir(root, { recursive: true });
  for (const [file, source] of [
    ["index.js", `module.exports = ${JSON.stringify(contents)};\n`],
    ["package.json", '{"main":"index.js"}\n'],
  ] as const) {
    const destination = NodePath.join(root, file);
    const previous = await NodeFSP.readFile(destination, "utf8").catch(() => null);
    if (previous !== source) await NodeFSP.writeFile(destination, source);
  }
}

export const generateDeviceStreamScript = async () =>
  writeModule("device-stream", await bundle("devices", "device-stream", "T3DeviceStream"));
export const generatePreviewStreamScript = async () =>
  writeModule("preview-stream", await bundle("browser", "preview-stream", "T3PreviewStream"));

// The page gets no network and no access to the document around it.
const GECKO_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'";
// The app's own bar and states replace the viewer's.
const GECKO_STYLE = `
nav, footer, #splash > * { display: none !important; }
html, body { overflow: auto; overscroll-behavior: none; }
body { display: block; height: auto; }
main { width: var(--page-width) !important; margin: 0 auto; }
#stage { box-shadow: none; border-radius: 0; }
#view { touch-action: pan-x pan-y; overscroll-behavior: auto contain; }
`;

/** Bundles the vendored Remote Tabs viewer into one page for a sandboxed frame. */
export async function generateGeckoViewer() {
  const source = NodePath.join(mobileRoot, "src/nostreka/remote-tabs");
  const [html, css, script] = await Promise.all([
    NodeFSP.readFile(NodePath.join(source, "embedded.html"), "utf8"),
    NodeFSP.readFile(NodePath.join(source, "view.css"), "utf8"),
    bundle("browser", "gecko-viewer", "RemoteTabs"),
  ]);
  const replaced = html
    .replace(
      /<link rel="icon"[^>]*>/,
      `<meta http-equiv="Content-Security-Policy" content="${GECKO_POLICY}">`,
    )
    .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}${GECKO_STYLE}</style>`)
    .replace(
      /<script [^>]*><\/script>/,
      () => `<script type="module">${script.replace(/<\/script/gi, "<\\/script")}</script>`,
    )
    .replace(/<img class="mark"[^>]*>/, "");
  if (/(?:src|href)="\.\//.test(replaced)) throw new Error("The viewer page still names a file.");
  await writeModule("gecko-viewer", replaced);
}

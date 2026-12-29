import { useGT } from "gt-react-native";
import { type ReactNode } from "react";
import { View } from "react-native";
import { splitDocumentNotes, type CheckNote, type SourcesNote } from "./documentNotes";
import { useLandscapeColors } from "./Landscape";
import { Muted } from "./SpaceLists";
import { Disclosure } from "./TetControls";
import { TetMarkdown } from "./TetMarkdown";

/** The Space and the name of the document a text comes from. */
interface Origin {
  readonly spaceId: string;
  readonly document: string;
}

/** A Markdown document, with its `check` and `sources` blocks set apart from the text. */
export function TetDocumentText({ text, ...origin }: Origin & { text: string }) {
  return splitDocumentNotes(text).map((segment) =>
    segment.kind === "markdown" ? (
      <TetMarkdown key={segment.offset} text={segment.markdown} {...origin} />
    ) : segment.kind === "check" ? (
      <CheckView key={segment.offset} check={segment.check} origin={origin} />
    ) : (
      <SourcesView key={segment.offset} sources={segment.sources} origin={origin} />
    ),
  );
}

function NoteFrame({ children }: { children: ReactNode }) {
  const colors = useLandscapeColors();
  return (
    <View style={{ borderLeftWidth: 2, borderLeftColor: colors.line, paddingLeft: 12, gap: 6 }}>
      {children}
    </View>
  );
}

function CheckView({ check, origin }: { check: CheckNote; origin: Origin }) {
  const gt = useGT();
  const { result, uncertain, steps, sources, versions } = check;
  const parts = [
    { label: gt({ context: "how a check was carried out" })`Steps`, text: steps },
    { label: gt({ context: "what a check was based on" })`Sources`, text: sources },
    { label: gt({ context: "the versions a check covered" })`Versions`, text: versions },
  ].flatMap(({ label, text }) => (text ? [{ label, text }] : []));
  return (
    <NoteFrame>
      <Muted>{gt`What was checked here`}</Muted>
      <TetMarkdown text={result} {...origin} />
      {uncertain ? (
        <View>
          <Muted>{gt`Uncertain:`}</Muted>
          <TetMarkdown text={uncertain} {...origin} />
        </View>
      ) : (
        <Muted>{gt`Limits of this check were not recorded.`}</Muted>
      )}
      {parts.length ? (
        <Disclosure label={parts.map(({ label }) => label).join(" · ")}>
          <View style={{ gap: 10 }}>
            {parts.map(({ label, text }) => (
              <View key={label} style={{ gap: 2 }}>
                <Muted>{label}</Muted>
                <TetMarkdown text={text} {...origin} />
              </View>
            ))}
          </View>
        </Disclosure>
      ) : null}
    </NoteFrame>
  );
}

function SourcesView({ sources, origin }: { sources: SourcesNote; origin: Origin }) {
  const gt = useGT();
  return (
    <NoteFrame>
      <Disclosure label={gt`Sources: ${{ n: sources.count }}`}>
        <TetMarkdown text={sources.markdown} {...origin} />
      </Disclosure>
    </NoteFrame>
  );
}

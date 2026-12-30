import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useLandscapeColors } from "./Landscape";
import {
  DECISIONS_FILE,
  readSpaceDecisions,
  type Decision,
  type DecisionScope,
  type DocumentDecisionsResponse,
} from "./spaceDecisions";
import { Muted } from "./SpaceLists";
import { SPACE_ONLY_FILTER } from "./spaceTopics";
import { Disclosure } from "./TetControls";
import { nostrekaTetClient as tet } from "./tetClient";
import { TetMarkdown } from "./TetMarkdown";
import { Heading, Row, useTetRead } from "./TetPage";
import { useOpenTetLink } from "./useOpenTetLink";
import { useThreadSpaces } from "./useReading";

export function useScopeLabel() {
  const gt = useGT();
  return ({ kind, name }: DecisionScope) =>
    kind === "space" ? gt`Whole Space` : gt`Project: ${{ name }}`;
}

/** The decisions in force where a document lives. An older home knows none, and then nothing shows. */
export function DocumentDecisions({
  spaceId,
  name,
  itemId,
}: {
  spaceId: string;
  name: string;
  itemId?: string | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const scopeLabel = useScopeLabel();
  const { owningSpaceOf } = useThreadSpaces();
  const read = useCallback(
    (signal: AbortSignal) =>
      tet.call<DocumentDecisionsResponse>(
        "documentDecisions",
        spaceId,
        itemId ? { itemId } : { name },
        signal,
      ),
    [spaceId, name, itemId],
  );
  const { last } = useTetRead(read, true);
  const total = last?.scopes.reduce((sum, { count }) => sum + count, 0) ?? 0;
  if (
    !last ||
    (total === 0 &&
      !last.linked.length &&
      !last.partial &&
      !last.scopes.some(({ unparsed }) => unparsed))
  )
    return null;
  const { scopes, linked, partial } = last;
  const openScope = (scope: DecisionScope) =>
    navigation.dispatch(
      StackActions.push("Space", {
        spaceId: owningSpaceOf(spaceId),
        initialTab: "topics",
        initialView: "decisions",
        initialProjectFilter: scope.kind === "space" ? SPACE_ONLY_FILTER : scope.spaceId,
      }),
    );
  const scopeRow = (scope: DecisionScope) => {
    const { spaceId: key, kind, name: project, count } = scope;
    if (count === 0)
      return (
        <Row
          key={key}
          title={scopeLabel(scope)}
          subtitle={gt`This file isn’t split into separate decisions.`}
          onPress={() => openScope(scope)}
        />
      );
    const place = kind === "space" ? gt`Whole Space` : gt`Project ${{ name: project }}`;
    return (
      <Row
        key={key}
        title={gt`${{ scope: place }}: all ${{ n: count }}`}
        onPress={() => openScope(scope)}
      />
    );
  };
  return (
    <Disclosure
      label={
        linked.length
          ? gt`Decisions: ${{ n: linked.length }} about this document`
          : total > 0
            ? gt`Decisions in force: ${{ n: total }}`
            : gt({ context: "what is settled and applies in a Space" })`Decisions`
      }
    >
      {linked.map((decision) => {
        const scope = scopes.find((entry) => entry.spaceId === decision.spaceId);
        return (
          <Row
            key={`${decision.spaceId}/${decision.slug}`}
            title={decision.title}
            subtitle={scope && scopeLabel(scope)}
            onPress={() =>
              navigation.dispatch(
                StackActions.push("TetDocument", {
                  spaceId: decision.spaceId,
                  name: DECISIONS_FILE,
                  anchor: decision.slug,
                }),
              )
            }
          />
        );
      })}
      {scopes.filter(({ count, unparsed }) => count > 0 || unparsed).map(scopeRow)}
      {partial ? <Muted>{gt`Couldn’t read some decisions. Try again.`}</Muted> : null}
    </Disclosure>
  );
}

/** One decision out of `decisions.md`, or the whole file when it is not there or cannot be read. */
export function DecisionOrFile({
  spaceId,
  slug,
  children: file,
}: {
  spaceId: string;
  slug: string;
  children: ReactNode;
}) {
  const gt = useGT();
  const read = useCallback((signal: AbortSignal) => readSpaceDecisions(spaceId, signal), [spaceId]);
  const { last, lastError, status } = useTetRead(read, true);
  if (!last) return lastError === undefined ? status : file;
  // The answer for a project also holds its Space's decisions, which can have the same slug.
  const decision = last.decisions.find(
    (entry) => entry.spaceId === spaceId && entry.slug === slug.toLowerCase(),
  );
  const scope = last.scopes.find((entry) => entry.spaceId === spaceId);
  if (decision) return <DecisionView decision={decision} scope={scope} />;
  return (
    <>
      {/* Without its scope the file was not read, so the decision may well be there. */}
      {scope ? (
        <Muted>{gt`This decision was renamed or removed. Here is the whole file.`}</Muted>
      ) : null}
      {file}
    </>
  );
}

export function DecisionView({
  decision,
  scope,
}: {
  decision: Decision;
  scope: DecisionScope | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const scopeLabel = useScopeLabel();
  const { spaceId, title, text, conditions, exceptions, reason, confirmation, documents } =
    decision;
  const openLink = useOpenTetLink(spaceId, DECISIONS_FILE);
  const openDocument = (name: string, anchor?: string) =>
    navigation.dispatch(
      StackActions.push("TetDocument", { spaceId, name, ...(anchor ? { anchor } : {}) }),
    );
  const markdown = (part: string) => (
    <TetMarkdown text={part} spaceId={spaceId} document={DECISIONS_FILE} />
  );
  return (
    <>
      <View style={{ gap: 4 }}>
        <Heading>{title}</Heading>
        {scope ? <Muted>{scopeLabel(scope)}</Muted> : null}
      </View>
      {text ? markdown(text) : null}
      {conditions ? <Labelled label={gt`Applies to`}>{markdown(conditions)}</Labelled> : null}
      {exceptions ? <Labelled label={gt`Exceptions`}>{markdown(exceptions)}</Labelled> : null}
      {reason ? (
        <Labelled label={gt({ context: "the reason for a decision" })`Why`}>
          {markdown(reason)}
        </Labelled>
      ) : null}
      <Labelled label={gt({ context: "where a decision was confirmed" })`Source`}>
        {confirmation.map(({ label, href }) =>
          href ? (
            <Row key={`${label}/${href}`} title={label} onPress={() => void openLink(href)} />
          ) : (
            <SourceText key={label}>{label}</SourceText>
          ),
        )}
        {confirmation.length === 0 ? (
          <Muted>{gt`Source not recorded. This decision is in force.`}</Muted>
        ) : null}
      </Labelled>
      {documents.length ? (
        <Labelled label={gt`Documents`}>
          {documents.map(({ name, anchor }) => (
            <Row
              key={`${name}#${anchor ?? ""}`}
              title={name}
              onPress={() => openDocument(name, anchor)}
            />
          ))}
        </Labelled>
      ) : null}
      <Row title={gt`Open decisions.md`} onPress={() => openDocument(DECISIONS_FILE)} />
    </>
  );
}

function SourceText({ children }: { children: string }) {
  const colors = useLandscapeColors();
  return (
    <Text selectable style={{ color: colors.text, fontSize: 16 }}>
      {children}
    </Text>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <Muted>{label}</Muted>
      {children}
    </View>
  );
}

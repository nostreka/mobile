import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, type ReactNode } from "react";
import type { Citation, CitedSource } from "./citedSource";
import { DecisionView } from "./DocumentDecisions";
import { fileName } from "./documentLinks";
import { Muted } from "./SpaceLists";
import { TetDocumentText } from "./TetDocumentText";
import { nostrekaTetClient as tet } from "./tetClient";
import { Row, useTetRead } from "./TetPage";

/** The entry an answer cites, in the version it used. The home checks access each time this opens. */
export function CitedDocument({
  spaceId,
  cited,
  children: file,
}: {
  spaceId: string;
  cited: Citation;
  children: (source: CitedSource) => ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const read = useCallback(
    (signal: AbortSignal) => tet.call<CitedSource>("citedSource", spaceId, { ...cited }, signal),
    [spaceId, cited],
  );
  const { data: source, status } = useTetRead(read);
  if (!source) return status;
  const { name, decision, section, isCurrent, gone } = source;
  const open = (anchor?: string) =>
    navigation.dispatch(
      StackActions.push("TetDocument", {
        spaceId: source.spaceId,
        name,
        ...(anchor ? { anchor } : {}),
      }),
    );
  return (
    <>
      {gone ? (
        <Muted>{gt`The version the answer used is no longer kept. This is the current one.`}</Muted>
      ) : isCurrent === false ? (
        <>
          <Muted>{gt`This is the version the answer used. A newer one exists.`}</Muted>
          <Row title={gt`Open the newer version`} onPress={() => open(decision?.slug)} />
        </>
      ) : null}
      {decision ? (
        <DecisionView
          decision={decision}
          scope={{
            spaceId: source.spaceId,
            name: source.space,
            kind: source.project ? "project" : "space",
            count: 1,
          }}
        />
      ) : section ? (
        <>
          <TetDocumentText text={section.text} spaceId={source.spaceId} document={name} />
          {isCurrent ? (
            <Row title={gt`Open ${{ name: fileName(name) }}`} onPress={() => open()} />
          ) : null}
        </>
      ) : (
        file(source)
      )}
    </>
  );
}

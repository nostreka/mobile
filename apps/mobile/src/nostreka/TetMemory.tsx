import { useGT, useLocale } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Text, TextInput, View } from "react-native";
import { uuidv4 } from "../lib/uuid";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { Heading, TetPage, useTetRead } from "./TetPage";
import { useOpenPassage, type PassageRef } from "./TetHistory";
import { nostrekaTetClient as tet } from "./tetClient";

type Claim = {
  id: string;
  page: "about" | "current";
  text: string;
  tentative: boolean;
  pending?: boolean;
  unavailable?: boolean;
  sources: { ref: PassageRef; origin?: { ref: PassageRef }; createdAt?: string }[];
};
type Pages = {
  claims: Claim[];
  revision: number;
  previous: { id: string }[];
  canCorrect: boolean;
  /** Missing on a home that predates the switch. */
  enabled?: boolean;
};

export function TetMemoryScreen() {
  const colors = useLandscapeColors();
  const gt = useGT();
  const locale = useLocale();
  const open = useOpenPassage();
  const baseline = useRef<Set<string> | null>(null);
  const revision = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.pageRevision,
  );
  const read = useCallback(
    async (signal: AbortSignal) => {
      const pages = await tet.call<Pages>("memoryPages", "personal", {}, signal);
      if (!signal.aborted && !baseline.current)
        baseline.current = new Set(pages.previous.map((c) => c.id));
      return { ...pages, baseline: baseline.current, revisionAtRead: revision };
    },
    [revision],
  );
  const { data, status, reload } = useTetRead(read);
  const [edit, setEdit] = useState<{ id: string; text: string; commandId: string }>();
  const [removed, setRemoved] = useState<{ claim: Claim; position: number }[]>([]);
  const [changed, setChanged] = useState<Pages>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const pages = data && changed && changed.revision > data.revision ? changed : data;
  async function change(claim: Claim, operation: "remove" | "restore" | "correct") {
    if (busy) return;
    setBusy(true);
    setFailed(undefined);
    const correction = operation === "correct" ? edit : undefined;
    const language = locale === "pl" ? "pl" : "en";
    try {
      if (correction) {
        await tet.call("memoryPages", "personal", {
          id: claim.id,
          replacement: correction.text.trim(),
          commandId: correction.commandId,
          language,
        });
        setEdit(undefined);
        reload();
      } else {
        const result = await tet.call<Pages>("memoryPages", "personal", { [operation]: claim.id });
        if (result.claims.some((c) => c.id === claim.id) !== (operation === "restore")) {
          setFailed(claim.id);
          setBusy(false);
          return;
        }
        setChanged(result);
        setRemoved((old) =>
          operation === "remove"
            ? [
                ...old,
                {
                  claim,
                  position: pages?.claims.filter((c) => c.page === claim.page).indexOf(claim) ?? 0,
                },
              ]
            : old.filter((c) => c.claim.id !== claim.id),
        );
      }
    } catch {
      setFailed(claim.id);
    }
    setBusy(false);
  }
  return (
    <TetPage title={gt`Memory`}>
      {status}
      {pages?.enabled === false && (
        <Text style={{ color: colors.muted }}>
          {gt`Memory is off, so Tet doesn’t use these entries. Turn it on under Reminders.`}
        </Text>
      )}
      {pages && !pages.claims.length && !removed.length ? (
        <Text
          style={{ color: colors.muted }}
        >{gt`Tet will keep notes here about you and what you’re working on.`}</Text>
      ) : (
        pages &&
        (["about", "current"] as const).map((page) => {
          const rows = pages.claims.filter((c) => c.page === page);
          for (const { claim, position } of [...removed].reverse())
            if (claim.page === page && !rows.some((row) => row.id === claim.id))
              rows.splice(position, 0, claim);
          return (
            <View key={page} style={{ gap: 10 }}>
              <Heading>{page === "about" ? gt`About you` : gt`What’s going on`}</Heading>
              {!rows.length && <Text style={{ color: colors.muted }}>{gt`No entries yet.`}</Text>}
              {rows.map((claim) => {
                const { id, text } = claim;
                const gone = !pages.claims.includes(claim);
                return (
                  <View
                    key={id}
                    style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}
                  >
                    {!gone && (
                      <View style={{ flexDirection: "row", gap: 12 }}>
                        {!data?.baseline?.has(id) && (
                          <Text style={{ color: colors.accent }}>{gt`New`}</Text>
                        )}
                        {claim.tentative && (
                          <Text style={{ color: colors.question }}>{gt`Unconfirmed`}</Text>
                        )}
                      </View>
                    )}
                    <Text
                      selectable
                      style={{
                        color: colors.text,
                        fontSize: 16,
                        textDecorationLine: gone ? "line-through" : "none",
                      }}
                    >
                      {text}
                    </Text>
                    {gone ? (
                      <Action
                        disabled={busy}
                        label={gt`Undo`}
                        onPress={() => void change(claim, "restore")}
                      />
                    ) : edit?.id === id ? (
                      <>
                        <TextInput
                          autoFocus
                          multiline
                          accessibilityLabel={gt`Corrected information`}
                          style={[
                            styles.input,
                            { backgroundColor: colors.surface, color: colors.text },
                          ]}
                          editable={!busy}
                          value={edit.text}
                          onChangeText={(value) =>
                            setEdit({ id, text: value, commandId: uuidv4() })
                          }
                        />
                        <Text
                          style={{ color: colors.muted }}
                        >{gt`Tet will receive the correction in the thread.`}</Text>
                        <View style={[styles.actions, { flexWrap: "wrap" }]}>
                          <Action
                            disabled={busy}
                            label={gt`Cancel`}
                            onPress={() => setEdit(undefined)}
                          />
                          <Action
                            label={gt`Send correction`}
                            disabled={busy || !edit.text.trim() || edit.text.trim() === text}
                            onPress={() => void change(claim, "correct")}
                          />
                        </View>
                      </>
                    ) : (
                      <>
                        {claim.unavailable && (
                          <Text
                            style={{ color: colors.muted }}
                          >{gt`Source temporarily unavailable.`}</Text>
                        )}
                        {claim.pending && (
                          <Text
                            style={{ color: colors.muted }}
                          >{gt`Sent to Tet. Waiting for the memory update.`}</Text>
                        )}
                        <View style={[styles.actions, { flexWrap: "wrap" }]}>
                          {claim.sources.map(({ ref, origin, createdAt }, i) => (
                            <Action
                              key={JSON.stringify(ref)}
                              label={[
                                origin ? gt`Original request` : gt`Source`,
                                claim.sources.length > 1 ? i + 1 : null,
                                createdAt ? new Date(createdAt).toLocaleDateString() : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                              onPress={() => open(origin?.ref ?? ref)}
                            />
                          ))}
                          {pages.canCorrect && !claim.pending && (
                            <Action
                              label={gt`Correct`}
                              disabled={busy || !!edit}
                              onPress={() => setEdit({ id, text, commandId: uuidv4() })}
                            />
                          )}
                          <Action
                            disabled={busy}
                            label={gt`Remove`}
                            onPress={() => void change(claim, "remove")}
                          />
                        </View>
                      </>
                    )}
                    {failed === id && (
                      <Text
                        accessibilityRole="alert"
                        style={{ color: colors.danger }}
                      >{gt`Could not confirm the action. Try again.`}</Text>
                    )}
                  </View>
                );
              })}
            </View>
          );
        })
      )}
    </TetPage>
  );
}

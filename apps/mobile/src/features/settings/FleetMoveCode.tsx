import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { FleetPassphraseField, useFleetPassphrase } from "./FleetPassphraseField";
import { errorCode, errorStatus } from "./fleetShared";

const moveCommand = "nostreka-ai connect move";

type Moves = Awaited<ReturnType<typeof session.openMoveCode>>;

export function FleetMoveCode({
  initial,
  onConsumed,
  onDone,
}: {
  readonly initial?: string;
  readonly onConsumed: () => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const [submitted, setSubmitted] = useState(initial);
  const busy = !!submitted;
  const [moves, setMoves] = useState<Moves>();
  const phrase = useFleetPassphrase(!busy && !moves);
  const [code, setCode] = useState<string | null>(null);
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const wrong = gt`Passphrase doesn’t match. Try again.`;
  const offline = gt`Could not update the connection. Try again.`;
  const update = gt`Update Nostreka on this computer first.`;
  const timeout = gt`The other device doesn't answer. Keep the code open on it and try again.`;
  const controller = useRef<AbortController | null>(null);

  const fail = (cause: unknown) => {
    controller.current?.abort();
    controller.current = null;
    setMoves(undefined);
    setCode(null);
    setError(
      errorCode(cause) === "passphrase"
        ? undefined
        : errorStatus(cause) === 403
          ? wrong
          : errorStatus(cause) === 426
            ? update
            : offline,
    );
  };
  const handleFailure = useEffectEvent(fail);
  const consumed = useEffectEvent(onConsumed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open the code with the phrase just checked, and forget the phrase once Connect answers.
  useEffect(() => {
    if (!submitted) return;
    const request = new AbortController();
    controller.current = request;
    void session
      .openMoveCode(submitted, request.signal)
      .then(
        (active) => {
          if (request.signal.aborted) return;
          setCode(active.code);
          setMoves(active);
        },
        (cause) => {
          if (!request.signal.aborted) handleFailure(cause);
        },
      )
      .finally(() => {
        setSubmitted(undefined);
        consumed();
      });
  }, [submitted]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clear the exchange on dismissal, even if the opening request already finished.
  useEffect(() => () => controller.current?.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Poll Connect serially so two requests cannot answer the same computer.
  useEffect(() => {
    if (!moves) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await moves.check();
        if (stopped) return;
        setError(undefined);
        setCode(result.code);
        if (result.moved.length)
          setMoved((current) => ({
            ...current,
            ...Object.fromEntries(result.moved.map((h) => [h.id, h.name])),
          }));
      } catch (cause) {
        if (stopped) return;
        if (errorCode(cause) === "passphrase" || errorStatus(cause) === 426)
          return handleFailure(cause);
        setError(errorCode(cause) === "move-timeout" ? timeout : offline);
      }
      timer = setTimeout(() => void poll(), 1500);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [moves, timeout, offline]);

  const submit = () => {
    if (!phrase.complete || busy) return;
    setSubmitted(phrase.value);
    setError(undefined);
    phrase.clear();
  };
  return (
    <>
      <AppText
        accessibilityRole="header"
        className="text-2xl font-t3-semibold"
      >{gt`Move your computers`}</AppText>
      {moves ? (
        <>
          <AppText className="text-base leading-6 text-foreground-muted">{gt`On each computer with agents, open Nostreka and enter this code:`}</AppText>
          {code ? (
            <AppText
              selectable
              className="rounded-2xl bg-grouped-card p-5 text-center text-4xl font-t3-bold tracking-widest"
            >
              {code.slice(0, 3)} {code.slice(3)}
            </AppText>
          ) : (
            <Button
              fullWidth
              tone="primary"
              label={gt`Show a new code`}
              onPress={() => setCode(moves.next())}
            />
          )}
          <AppText className="text-base text-foreground-muted">{gt`On a server, run this over SSH:`}</AppText>
          <AppText selectable className="rounded-2xl bg-grouped-card p-4 font-mono">
            {moveCommand}
          </AppText>
          {Object.entries(moved).map(([id, name]) => (
            <View key={id} className="gap-1">
              <AppText className="font-t3-medium">{name}</AppText>
              <AppText className="text-foreground-muted">{gt`Moved`}</AppText>
            </View>
          ))}
          <AppText className="text-sm text-foreground-muted">{gt`Computers you move will appear here.`}</AppText>
        </>
      ) : (
        <>
          {!busy && <FleetPassphraseField phrase={phrase} disabled={false} onSubmit={submit} />}
          <Button
            fullWidth
            tone="primary"
            label={gt`Show a new code`}
            disabled={!phrase.complete}
            loading={busy}
            onPress={submit}
          />
        </>
      )}
      {error && (
        <AppText accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </AppText>
      )}
      <Button
        fullWidth
        tone="text"
        label={gt`Finish later`}
        onPress={() => {
          controller.current?.abort();
          onDone();
        }}
      />
    </>
  );
}

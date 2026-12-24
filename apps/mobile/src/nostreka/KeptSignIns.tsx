import { useFocusEffect } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { type ReactNode, useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import * as Dialog from "../components/ui/Dialog";
import { NoTabAccess } from "../features/browser/BrowserPreviewRouteScreen";
import { nostrekaBrowserTabs } from "./browserTabs";
import type { KeptSignIns as Kept, KeptSignInsAction } from "./connect/browser-page.mjs";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { Heading } from "./TetPage";
import { Toggle } from "./TetReminderEditor";

export function AccessNotice({ children, action }: { children: string; action?: ReactNode }) {
  const colors = useLandscapeColors();
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
        {children}
      </Text>
      {action}
    </View>
  );
}

/** The sites the owner's Browser stays signed in to. The phone stores nothing of it. */
export function KeptSignIns() {
  const gt = useGT();
  const browsers = useSyncExternalStore(
    nostrekaBrowserTabs.subscribe,
    nostrekaBrowserTabs.browsers,
  );
  if (!browsers) return null;
  if (browsers.length === 0)
    return (
      <View style={{ gap: 8 }}>
        <Heading>{gt`Kept sign-ins`}</Heading>
        <NoTabAccess Notice={AccessNotice} />
      </View>
    );
  return browsers.map((id) => (
    <BrowserSignIns
      key={id}
      browser={id}
      name={browsers.length > 1 ? `Browser ${id.slice(0, 8)}` : null}
    />
  ));
}

function BrowserSignIns({ browser, name }: { browser: string; name: string | null }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [state, setState] = useState<{ kept: Kept | null; failed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const run = useCallback(
    async (action: KeptSignInsAction, target?: { site?: string; keep?: boolean }) => {
      const request = ++latest.current;
      setBusy(true);
      const next = await nostrekaBrowserTabs.signIns(browser, action, target).then(
        (kept) => ({ kept, failed: false }),
        async () => ({
          // The request may have worked anyway, so read the list again.
          kept:
            action === "signIns"
              ? null
              : await nostrekaBrowserTabs.signIns(browser).catch(() => null),
          failed: true,
        }),
      );
      if (request !== latest.current) return;
      setState(next);
      setBusy(false);
    },
    [browser],
  );
  useFocusEffect(
    useCallback(() => {
      void run("signIns");
    }, [run]),
  );
  if (!state || state.kept?.available === false) return null;
  const { kept, failed } = state;
  const signOut = gt({ context: "verb, ends the sign-in kept for one website" })`Sign out`;
  const signOutAll = () =>
    void Dialog.confirm({
      title: gt`Sign out everywhere`,
      message: gt`Sign out of every kept site? Open pages will reload.`,
      confirmText: signOut,
      destructive: true,
      onConfirm: () => void run("signOutAll"),
    });
  return (
    <View style={{ gap: 8 }}>
      <Heading>{gt`Kept sign-ins`}</Heading>
      {name ? <Text style={{ color: colors.text, fontWeight: "600" }}>{name}</Text> : null}
      {failed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {kept ? gt`Couldn’t confirm the change. Check the list.` : gt`Browser is unavailable.`}
        </Text>
      ) : null}
      {!kept ? (
        <View style={styles.buttons}>
          <Action label={gt`Try again`} disabled={busy} onPress={() => void run("signIns")} />
        </View>
      ) : (
        <>
          <Toggle
            label={gt`Tet’s helpers use these sign-ins in new tabs`}
            value={kept.kept}
            disabled={busy}
            onChange={(keep) => void run("keepSignIns", { keep })}
          />
          {!kept.sites ? (
            <Text style={{ color: colors.muted }}>
              {gt`Update Browser to see the sites and sign out.`}
            </Text>
          ) : kept.sites.length === 0 ? (
            <Text style={{ color: colors.muted }}>
              {gt`No sites yet. Take over a page and choose “Stay signed in here” before you sign in.`}
            </Text>
          ) : (
            <>
              {kept.sites.map((site) => (
                <View key={site} style={[styles.actions, { gap: 12 }]}>
                  <Text style={{ color: colors.text, fontSize: 16, flex: 1 }}>{site}</Text>
                  <Action
                    label={signOut}
                    accessibilityLabel={`${signOut} · ${site}`}
                    disabled={busy}
                    onPress={() => void run("signOut", { site })}
                  />
                </View>
              ))}
              <View style={[styles.buttons, { marginLeft: -8 }]}>
                <Action
                  label={gt`Sign out everywhere`}
                  destructive
                  disabled={busy}
                  onPress={signOutAll}
                />
              </View>
            </>
          )}
        </>
      )}
    </View>
  );
}

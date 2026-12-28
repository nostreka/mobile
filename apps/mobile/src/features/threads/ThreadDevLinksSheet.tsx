import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { type DevLink, DevLinkError, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Linking, Platform, Pressable, Share, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FitSheet } from "../../components/ui/FitSheet";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useDeadlinePassed, useNowMinuteMs } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useDevLinks } from "../../nostreka/useDevLinks";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

const COPY_FEEDBACK_DURATION_MS = 1200;
const isDevLinkError = Schema.is(DevLinkError);

const ERROR_TEXT: Record<DevLinkError["reason"], string> = {
  unavailable: msg("Public links are not available right now. Try again in a moment."),
  forbidden: msg("This account may not publish links."),
  disabled: msg("The preview tunnel is turned off on this computer."),
  own_port: msg("Seszat itself uses this port, so it cannot be shared."),
  not_listening: msg("Nothing is running on this port. Start the development server first."),
  limit: msg("There are too many public links. Stop one first."),
};

function parsePort(text: string): number | null {
  const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
  return port >= 1 && port <= 65_535 ? port : null;
}

function LinkAction(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      className="min-h-14 flex-1 items-center justify-center gap-1 rounded-xl active:bg-subtle"
    >
      <SymbolView name={props.icon} size={20} tintColorClassName="accent-foreground" />
      <Text numberOfLines={1} className="text-xs text-foreground-secondary">
        {props.label}
      </Text>
    </Pressable>
  );
}

function DevLinkCard({ link, onStop }: { readonly link: DevLink; readonly onStop: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs();
  const [copiedAtMs, setCopiedAtMs] = useState<number | null>(null);
  const copyFeedbackEnded = useDeadlinePassed(
    copiedAtMs === null ? null : copiedAtMs + COPY_FEEDBACK_DURATION_MS,
  );
  const copied = copiedAtMs !== null && !copyFeedbackEnded;
  const port = String(link.port);
  const time = formatDuration(Date.parse(link.expiresAt) - now, m);

  const copy = async () => {
    if (await tryCopyTextWithHaptic(link.url, { target: "public link" })) {
      setCopiedAtMs(Date.now());
    } else {
      Dialog.alert(gt`Could not copy`, gt`Try again.`);
    }
  };
  // A failure's cause can contain the URL, which is the credential, so neither of these logs it.
  const share = () => {
    // Android ignores `url`; iOS turns a `message` URL into plain text instead of a link preview.
    Share.share(Platform.OS === "ios" ? { url: link.url } : { message: link.url }).catch(() =>
      Dialog.alert(gt`Could not share the link`, gt`Copy it instead.`),
    );
  };
  const open = () => {
    Linking.openURL(link.url).catch(() =>
      Dialog.alert(gt`Could not open the link`, gt`Copy it instead.`),
    );
  };

  return (
    <View className="gap-1 rounded-2xl border border-border bg-card p-2">
      <View className="flex-row items-center gap-2 pl-2">
        <View className="min-w-0 flex-1">
          <Text className="text-base font-t3-medium text-foreground">{gt`Port ${{ port }}`}</Text>
          <Text className="text-xs text-foreground-muted">{gt`Ends in ${{ time }}`}</Text>
        </View>
        <Button
          label={gt({ context: "verb, ends a public link" })`Stop`}
          accessibilityLabel={gt`Stop the link to port ${{ port }}`}
          tone="text"
          onPress={onStop}
        />
      </View>
      <View className="flex-row">
        <LinkAction
          icon={copied ? "checkmark" : "doc.on.doc"}
          label={copied ? gt`Copied` : gt`Copy`}
          accessibilityLabel={copied ? gt`Copied` : gt`Copy the link to port ${{ port }}`}
          onPress={() => void copy()}
        />
        <LinkAction
          icon="square.and.arrow.up"
          label={gt`Share`}
          accessibilityLabel={gt`Share the link to port ${{ port }}`}
          onPress={share}
        />
        <LinkAction
          icon="safari"
          label={gt({ context: "verb, opens a link in the browser" })`Open`}
          accessibilityLabel={gt`Open the link to port ${{ port }}`}
          onPress={open}
        />
      </View>
    </View>
  );
}

export function ThreadDevLinksSheet({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly threadId: ThreadId }>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const devLinks = useDevLinks(environmentId, threadId);
  const createDevLink = useAtomCommand(serverEnvironment.createDevLink, { reportFailure: false });
  const revokeDevLink = useAtomCommand(serverEnvironment.revokeDevLink, { reportFailure: false });
  const [portText, setPortText] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState<ReadonlySet<string>>(new Set());
  const links = devLinks?.links.filter((link) => !stopped.has(link.id)) ?? [];
  const port = parsePort(portText);

  const create = async () => {
    if (port === null) return;
    setCreating(true);
    setError(null);
    const result = await createDevLink({ environmentId, input: { threadId, port } });
    setCreating(false);
    if (result._tag === "Success") {
      setPortText("");
      Keyboard.dismiss();
      return;
    }
    const cause = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    setError(
      isDevLinkError(cause)
        ? m(ERROR_TEXT[cause.reason])
        : gt`Could not create the link. Try again.`,
    );
  };

  const stop = async (id: string) => {
    setStopped((current) => new Set(current).add(id));
    const result = await revokeDevLink({ environmentId, input: { id } });
    if (result._tag === "Success") return;
    setStopped((current) => new Set([...current].filter((other) => other !== id)));
    Dialog.alert(gt`Could not stop the link`, gt`It still works. Try again.`);
  };

  return (
    <FitSheet
      avoidsKeyboard
      header={<SheetHeader title={gt`Public links`} onClose={() => navigation.goBack()} />}
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-5 px-5 pt-4"
    >
      {links.length > 0 ? (
        <View className="gap-3">
          {devLinks?.online === false ? (
            <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
              <T>Not reachable right now</T>
            </Text>
          ) : null}
          {links.map((link) => (
            <DevLinkCard key={link.id} link={link} onStop={() => void stop(link.id)} />
          ))}
        </View>
      ) : null}
      {devLinks === null ? (
        <Text className="text-sm text-foreground-muted">{m(ERROR_TEXT.unavailable)}</Text>
      ) : (
        <View className="gap-3">
          <Text className="text-sm text-foreground-secondary">
            <T>Anyone with the link can open this page for 24 hours.</T>
          </Text>
          <TextInput
            accessibilityLabel={gt`Port`}
            placeholder={gt`Port`}
            value={portText}
            onChangeText={(text) => {
              setPortText(text);
              setError(null);
            }}
            editable={!creating}
            keyboardType="number-pad"
            maxLength={5}
            className="rounded-[14px] px-4 py-3.5"
          />
          {error !== null ? (
            <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
              {error}
            </Text>
          ) : null}
          <Button
            label={creating ? gt`Creating link…` : gt`Create link`}
            tone="primary"
            fullWidth
            loading={creating}
            disabled={port === null}
            onPress={() => void create()}
          />
        </View>
      )}
    </FitSheet>
  );
}

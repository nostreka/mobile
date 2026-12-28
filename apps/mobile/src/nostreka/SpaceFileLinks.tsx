import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Share, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { tryCopyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { useLandscapeColors } from "./Landscape";
import { FileSheet } from "./SpaceFileSheets";
import {
  fileErrorStatus,
  type LinkActions,
  type LinkTarget,
  type SpaceFileLink,
} from "./spaceFiles";
import { Action, styles } from "./TetControls";
import { useTetRead } from "./TetPage";

type Props = { actions: LinkActions; onClose: () => void };

function LinkDetails({
  link,
  withdraw,
  copied,
  onCopy,
}: {
  link: SpaceFileLink;
  withdraw?: () => Promise<void>;
  copied: boolean;
  onCopy: (ok: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const { url, files, bytes } = link;
  const date = new Date(link.expires).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };
  return (
    <>
      <Text style={{ color: colors.muted }}>{gt`Works until ${{ date }}`}</Text>
      {withdraw ? (
        <Text style={{ color: colors.muted }}>
          {link.receive ? gt`Files received: ${{ files }}` : gt`Downloads: ${{ files }}`}
          {link.receive && bytes ? ` · ${formatAttachmentSize(bytes, m, locale)}` : null}
        </Text>
      ) : null}
      {url ? (
        <Text selectable style={{ color: colors.text }}>
          {url}
        </Text>
      ) : null}
      <View style={[styles.buttons, { minHeight: 44 }]}>
        {url ? (
          <>
            <Action
              disabled={busy}
              label={copied ? gt`Copied` : gt`Copy link`}
              onPress={() =>
                void run(async () => {
                  const ok = await tryCopyTextWithHaptic(url);
                  onCopy(ok);
                  setFailed(!ok);
                })
              }
            />
            <Action
              disabled={busy}
              label={gt`Share`}
              onPress={() =>
                void run(async () => {
                  await Share.share({ message: url });
                })
              }
            />
          </>
        ) : null}
        {withdraw ? (
          <Action
            destructive
            disabled={busy}
            label={gt({ context: "revoke a file link" })`Withdraw`}
            onPress={() => void run(withdraw)}
          />
        ) : null}
      </View>
      {failed ? (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.danger }}
        >{gt`Could not confirm the action. Try again.`}</Text>
      ) : null}
    </>
  );
}

const HOUR = 60 * 60 * 1000;
export function CreateFileLink({ actions, target, onClose }: Props & { target: LinkTarget }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [hours, setHours] = useState(7 * 24);
  const [copied, setCopied] = useState(false);
  const [created, setCreated] = useState<SpaceFileLink>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { name, receive } = target;
  const durations = [
    { hours: 1, title: gt({ context: "how long a link works" })`1 hour` },
    { hours: 24, title: gt`1 day` },
    { hours: 7 * 24, title: gt`7 days` },
    { hours: 30 * 24, title: gt`30 days` },
  ];
  const duration = durations.find((item) => item.hours === hours)?.title;
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      setCreated(await actions.create(target, Date.now() + hours * HOUR));
    } catch (cause) {
      const status = fileErrorStatus(cause);
      setError(
        status === 503
          ? gt`Links need a computer connected to an up-to-date Nostreka Connect.`
          : status === 409
            ? gt`Too many links. Withdraw one first.`
            : gt`Could not confirm the action. Try again.`,
      );
    }
    setBusy(false);
  };
  return (
    <FileSheet title={receive ? gt`Receive files by link` : gt`Share by link`} onClose={onClose}>
      {created ? (
        <>
          <LinkDetails link={created} copied={copied} onCopy={setCopied} />
          <Text style={{ color: colors.muted }}>{gt`You can withdraw it earlier in Links.`}</Text>
        </>
      ) : (
        <>
          <Text style={{ color: colors.text }}>
            {receive
              ? gt`Anyone with the link can add files to “${{ name }}”. They can’t see what is there or replace anything.`
              : gt`Anyone with the link can download “${{ name }}”. They can’t see other files or conversations.`}
          </Text>
          {receive ? (
            <Text
              style={{ color: colors.muted }}
            >{gt`Up to 2 GB per file and 10 GB in total.`}</Text>
          ) : null}
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={`${gt`How long it works`} · ${duration}`}
            actions={durations.map((item) => ({
              id: String(item.hours),
              title: item.title,
              state: item.hours === hours ? ("on" as const) : ("off" as const),
            }))}
            onPressAction={({ nativeEvent }) => setHours(Number(nativeEvent.event))}
          >
            <View style={[styles.buttons, { minHeight: 44 }]}>
              <Text style={{ color: colors.text }}>{gt`How long it works`}</Text>
              <Text style={{ color: colors.accent, fontWeight: "600" }}>{duration}</Text>
              <SymbolView name="chevron.down" size={12} tintColor={colors.accent} />
            </View>
          </Menu>
          {error ? (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {error}
            </Text>
          ) : null}
          <Action label={gt`Create link`} disabled={busy} onPress={() => void create()} />
        </>
      )}
    </FileSheet>
  );
}

export function FileLinks({ actions, spaceName, onClose }: Props & { spaceName: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [copiedId, setCopiedId] = useState<string>();
  const { data, status, reload } = useTetRead(actions.list);
  return (
    <FileSheet title={gt`Links`} onClose={onClose} tall>
      {status}
      {data && !data.online ? (
        <Text
          style={{ color: colors.danger }}
        >{gt`The computer with these files isn’t connected to Connect, so the links don’t work now.`}</Text>
      ) : null}
      {data?.links.length === 0 ? (
        <Text style={{ color: colors.muted }}>{gt`No active links.`}</Text>
      ) : null}
      {data?.links.map((link) => (
        <View
          key={link.id}
          style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}
        >
          <Text style={{ color: colors.text, fontWeight: "600" }}>{link.path || spaceName}</Text>
          <Text style={{ color: colors.muted }}>
            {link.receive ? gt`Receives files` : gt({ context: "file link permission" })`Download`}
          </Text>
          <LinkDetails
            link={link}
            copied={copiedId === link.id}
            onCopy={(ok) => setCopiedId(ok ? link.id : undefined)}
            withdraw={async () => {
              await actions.withdraw(link.id);
              reload();
            }}
          />
        </View>
      ))}
    </FileSheet>
  );
}

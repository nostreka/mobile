import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { weekdayShortLabel } from "@t3tools/client-runtime/weekday-label";
import { part, plural, useGT } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { useAnimatedRef } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { useWorkspaceBackNavigation } from "../features/layout/workspace/useAndroidWorkspaceNavigation";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { lookupOffIn, setLookupOff } from "./conversationLookup";
import { Landscape, useLandscapeColors } from "./Landscape";
import {
  callStatus,
  changeReminder,
  changeWatch,
  endEntrustedMatter,
  followReminders,
  loadReminders,
  reminders,
  setBackgroundSettings,
  setQuietHours,
  type TetBackgroundSettings,
  type TetEntrustedMatter,
  type TetMonitor,
  type TetQuietHours,
  type TetReleaseWatch,
  type TetReminder,
} from "./reminders";
import { Action, styles } from "./TetControls";
import { isTetRejection, nostrekaTetClient as tet } from "./tetClient";
import { TetCard } from "./TetMessage";
import { clockTime, DateField, TetReminderEditor, Toggle, wallTime } from "./TetReminderEditor";
import { useCacheLabel, useOfflineWindow } from "./useReading";

function reminderDate(at: string, locale: string) {
  const date = new Date(at);
  return date.toLocaleString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

function startNotice(updated: Awaited<ReturnType<typeof changeReminder>>) {
  return updated?.waiting ? "waiting" : "started";
}

function ReminderCard({
  row,
  disabled,
  onEdit,
}: {
  row: TetReminder;
  disabled: boolean;
  onEdit: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState<"started" | "waiting" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { title, task, onlyNews, repeat, risk } = row;
  const paused = row.status === "paused";
  const days =
    repeat?.days.length === 7
      ? gt`Every day`
      : repeat?.days.length === 5 && [1, 2, 3, 4, 5].every((day) => repeat.days.includes(day))
        ? gt`Weekdays`
        : repeat?.days.map((day) => weekdayShortLabel(day % 7, locale)).join(", ");
  const details = [
    paused ? gt({ context: "status of a reminder" })`Paused` : null,
    ...(repeat
      ? [
          days,
          wallTime(repeat.time).toLocaleTimeString(locale, { timeStyle: "short" }),
          repeat.timeZone === deviceTimeZone() ? null : repeat.timeZone,
        ]
      : [reminderDate(row.at, locale)]),
    onlyNews ? gt`only news` : null,
  ];
  const change = async (action: "pause" | "resume" | "cancel" | "run") => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await changeReminder(row, action);
      if (action === "run") setNotice(startNotice(updated));
    } catch (cause) {
      const status = callStatus(cause);
      setError(
        status === 409 || status === 404
          ? gt`This reminder changed in the meantime. Check the latest version and try again.`
          : isTetRejection(cause)
            ? gt`Tet rejected this request.`
            : action === "run"
              ? gt`Could not confirm the start. Check your conversation with Tet before trying again.`
              : gt`Could not confirm the action. Try again.`,
      );
    }
    setBusy(false);
  };
  const remove = task ? gt`Delete task` : gt`Cancel reminder`;
  const blocked = disabled || busy;
  return (
    <TetCard>
      <Text selectable style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
        {title}
      </Text>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
        {details.filter(Boolean).join(" · ")}
      </Text>
      {risk ? <Text style={{ color: colors.question }}>{risk}</Text> : null}
      {task ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
          >
            <Text style={{ color: colors.accent }}>{gt`What Tet does`}</Text>
            <SymbolView
              name={expanded ? "chevron.up" : "chevron.down"}
              size={12}
              tintColor={colors.accent}
            />
          </Pressable>
          {expanded ? (
            <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>
              {task}
            </Text>
          ) : null}
        </>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
          {notice === "waiting"
            ? gt`An earlier run is waiting for you in your conversation with Tet.`
            : gt`Started. The result will arrive in your conversation with Tet.`}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      ) : null}
      <View
        style={[styles.actions, { justifyContent: "flex-start", flexWrap: "wrap", marginLeft: -8 }]}
      >
        {task ? (
          <Action label={gt`Do it now`} disabled={blocked} onPress={() => void change("run")} />
        ) : null}
        <Action
          label={paused ? gt`Resume` : gt`Pause`}
          disabled={blocked}
          onPress={() => void change(paused ? "resume" : "pause")}
        />
        <Action label={gt`Edit`} disabled={blocked} onPress={onEdit} />
        <Action
          destructive
          label={remove}
          disabled={blocked}
          onPress={() =>
            void Dialog.confirm({
              title: `${remove}?`,
              message: title,
              confirmText: remove,
              cancelText: gt`Keep`,
              destructive: true,
              onConfirm: () => void change("cancel"),
            })
          }
        />
      </View>
    </TetCard>
  );
}

function EntrustedCard({ row, disabled }: { row: TetEntrustedMatter; disabled: boolean }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await endEntrustedMatter(row);
    } catch (cause) {
      const status = callStatus(cause);
      setError(
        status === 409 || status === 404
          ? gt`This matter changed in the meantime. Check the latest version and try again.`
          : isTetRejection(cause)
            ? gt`Tet rejected this request.`
            : gt`Could not confirm the action. Try again.`,
      );
    }
    setBusy(false);
  };
  return (
    <TetCard>
      <Text selectable style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
        {row.title}
      </Text>
      {row.scope ? (
        <Text selectable style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
          {row.scope}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      ) : null}
      <View
        style={[styles.actions, { justifyContent: "flex-start", flexWrap: "wrap", marginLeft: -8 }]}
      >
        <Action
          destructive
          label={gt`Stop watching`}
          disabled={disabled || busy}
          onPress={() => void end()}
        />
      </View>
    </TetCard>
  );
}

function WatchCard({ row, disabled }: { row: TetMonitor | TetReleaseWatch; disabled: boolean }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const release = "feedId" in row;
  const title = release ? row.agreement : row.title;
  const paused = row.status === "paused";
  const status = paused
    ? gt({ context: "status of a watch" })`Paused`
    : gt({ context: "status of a watch" })`Active`;
  const interval = (minutes: number) => {
    if (minutes % 1440 === 0) {
      const count = minutes / 1440;
      return gt`${plural({ count }, { "=1": "every day", one: part`every ${{ count }} day`, other: part`every ${{ count }} days` })}`;
    }
    if (minutes % 60 === 0) {
      const count = minutes / 60;
      return gt`${plural({ count }, { "=1": "every hour", one: part`every ${{ count }} hour`, other: part`every ${{ count }} hours` })}`;
    }
    const count = minutes;
    return gt`${plural({ count }, { "=1": "every minute", one: part`every ${{ count }} minute`, other: part`every ${{ count }} minutes` })}`;
  };
  const end = (until: string) => {
    const date = reminderDate(until, locale);
    return gt`until ${{ date }}`;
  };
  const details = release
    ? [status, row.source ?? row.feedId, gt`until the next stable release`]
    : [
        status,
        row.source,
        interval(row.everyMinutes),
        row.until ? end(row.until) : gt`until you cancel it`,
      ];
  const disconnected = !release && row.problem === "source";
  const warning = release
    ? row.risk
    : disconnected
      ? gt`This source is disconnected or was changed. Ask Tet to set up the watch again.`
      : row.problem === "background"
        ? gt`Background work is off, so Tet is not checking this now. You can turn it on below.`
        : row.problem === "check"
          ? gt`The last check failed. Tet will try again.`
          : null;
  const change = async (action: "pause" | "resume" | "cancel") => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await changeWatch(row, action);
    } catch (cause) {
      const code = callStatus(cause);
      setError(
        code === 409 || code === 404
          ? gt`This watch changed in the meantime. Check the latest version and try again.`
          : isTetRejection(cause)
            ? gt`Tet rejected this request.`
            : gt`Could not confirm the action. Try again.`,
      );
    }
    setBusy(false);
  };
  const blocked = disabled || busy;
  return (
    <TetCard>
      <Text selectable style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
        {title}
      </Text>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
        {details.filter(Boolean).join(" · ")}
      </Text>
      {warning ? <Text style={{ color: colors.question }}>{warning}</Text> : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      ) : null}
      <View
        style={[styles.actions, { justifyContent: "flex-start", flexWrap: "wrap", marginLeft: -8 }]}
      >
        {paused && disconnected ? null : (
          <Action
            label={paused ? gt`Resume` : gt`Pause`}
            disabled={blocked}
            onPress={() => void change(paused ? "resume" : "pause")}
          />
        )}
        <Action
          destructive
          label={gt`Cancel watch`}
          disabled={blocked}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Cancel watch?`,
              message: title,
              confirmText: gt`Cancel watch`,
              cancelText: gt`Keep`,
              destructive: true,
              onConfirm: () => void change("cancel"),
            })
          }
        />
      </View>
    </TetCard>
  );
}

const deviceTimeZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;

function QuietHours({ hours, disabled }: { hours: TetQuietHours; disabled: boolean }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  // The person's choice until the home confirms it.
  const [draft, setDraft] = useState<Pick<TetQuietHours, "start" | "end"> | null>(null);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const wanted = useRef<typeof draft>(null);
  const sending = useRef(false);
  const { start, end } = draft ?? hours;
  const same = start === end;
  // While on, equal times are an unfinished choice and are not sent: they would turn quiet hours off.
  const [on, setOn] = useState(!same);
  const [confirmed, setConfirmed] = useState(hours);
  if (confirmed !== hours) {
    setConfirmed(hours);
    if (!draft) setOn(hours.start !== hours.end);
  }
  const save = async (next: NonNullable<typeof draft>, enabled: boolean) => {
    setOn(enabled);
    setDraft(next);
    setError(false);
    setSaved(false);
    wanted.current = enabled && next.start === next.end ? null : next;
    if (sending.current) return;
    sending.current = true;
    // One write at a time, so a slow earlier choice cannot replace the latest one.
    while (wanted.current) {
      const sent: NonNullable<typeof draft> = wanted.current;
      wanted.current = null;
      try {
        await setQuietHours(sent);
        if (wanted.current) continue;
        setDraft((current) => (current === sent ? null : current));
        setSaved(true);
      } catch {
        if (wanted.current) continue;
        const known = reminders.getSnapshot().quiet ?? hours;
        setDraft(null);
        setOn(known.start !== known.end);
        setError(true);
      }
    }
    sending.current = false;
  };
  const elsewhere = hours.timeZone !== deviceTimeZone();
  return (
    <TetCard>
      <Toggle
        label={gt`Quiet hours`}
        value={on}
        disabled={disabled}
        onChange={(enabled) =>
          void save(
            enabled ? { start: "22:00", end: "08:00" } : { start: "00:00", end: "00:00" },
            enabled,
          )
        }
      />
      {on ? (
        <>
          <DateField
            label={gt`Quiet from`}
            mode="time"
            value={wallTime(start)}
            disabled={disabled}
            onChange={(value) => void save({ start: clockTime(value), end }, true)}
          />
          <DateField
            label={gt`Quiet until`}
            mode="time"
            value={wallTime(end)}
            disabled={disabled}
            onChange={(value) => void save({ start, end: clockTime(value) }, true)}
          />
          {elsewhere ? (
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              {gt`Time zone: ${{ zone: hours.timeZone }}`}
            </Text>
          ) : null}
          {same ? (
            <Text style={{ color: colors.danger }}>{gt`Choose two different times.`}</Text>
          ) : null}
        </>
      ) : null}
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
        {gt`Tet's suggestions and phone notifications wait until quiet hours end. Reminders you set for that time still arrive.`}
      </Text>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
        {gt`Quiet hours cover Tet's messages. Notifications from agent threads still arrive.`}
      </Text>
      {saved ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, fontSize: 13 }}>
          {gt({ context: "confirmation after a setting was saved" })`Saved`}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {gt`Could not save quiet hours. Try again.`}
        </Text>
      ) : null}
    </TetCard>
  );
}

function BackgroundWork({
  settings,
  disabled,
}: {
  settings: TetBackgroundSettings;
  disabled: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  // The person's choice until the home confirms it.
  const [draft, setDraft] = useState<Partial<TetBackgroundSettings> | null>(null);
  const [result, setResult] = useState<"saved" | "failed" | null>(null);
  const shown = { ...settings, ...draft };
  const save = async (change: Partial<TetBackgroundSettings>) => {
    setDraft(change);
    setResult(null);
    try {
      await setBackgroundSettings(change);
      setResult("saved");
    } catch {
      setResult("failed");
    }
    setDraft(null);
  };
  const blocked = disabled || draft !== null;
  const detail = { color: colors.muted, fontSize: 13, lineHeight: 19 };
  return (
    <TetCard>
      <Toggle
        label={gt`Background work`}
        value={shown.work}
        disabled={blocked}
        onChange={(work) => void save({ work })}
      />
      <Text style={detail}>
        {gt`Memory, ideas and the checks you ask for run on Tet’s model, also when you’re away. This uses some of your model limit. Reminders and recurring tasks always work.`}
      </Text>
      <Toggle
        label={gt`Memory`}
        value={shown.memory}
        disabled={blocked || !shown.work}
        onChange={(memory) => void save({ memory })}
      />
      <Text style={detail}>
        {gt`Tet keeps short notes about you and uses them in conversation. What you write while this is off stays out of them.`}
      </Text>
      {shown.ideas === undefined ? null : (
        <>
          <Toggle
            label={gt`Ideas`}
            value={shown.ideas}
            disabled={blocked || !shown.work}
            onChange={(ideas) => void save({ ideas })}
          />
          <Text style={detail}>
            {gt`Tet suggests things on its own, based on your conversations and connected sources.`}
          </Text>
        </>
      )}
      {result === "saved" ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, fontSize: 13 }}>
          {gt({ context: "confirmation after a setting was saved" })`Saved`}
        </Text>
      ) : result === "failed" ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {gt`Could not save this setting. Try again.`}
        </Text>
      ) : null}
    </TetCard>
  );
}

/** Only for the conversation with Tet. Each thread has its own choice in its menu. */
function DecisionLookup({ off, disabled }: { off: boolean; disabled: boolean }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const save = async (on: boolean) => {
    setWanted(on);
    setFailed(false);
    await setLookupOff("tet", !on).catch(() => setFailed(true));
    setWanted(null);
  };
  return (
    <TetCard>
      <Toggle
        label={gt`Check decisions`}
        value={wanted ?? !off}
        disabled={disabled || wanted !== null}
        onChange={(on) => void save(on)}
      />
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
        {gt`Tet can look up decisions and documents of your Spaces on its own. While this is off, it reads only a document you name.`}
      </Text>
      {failed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {gt`Could not save this setting. Try again.`}
        </Text>
      ) : null}
    </TetCard>
  );
}

export function TetRemindersScreen({
  route,
}: StaticScreenProps<{ section?: "quiet-hours" } | undefined>) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const back = useWorkspaceBackNavigation();
  const { bottom, left, right } = useSafeAreaInsets();
  const { grant, catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const lookupOff = lookupOffIn(catalog, "tet");
  const state = useSyncExternalStore(reminders.subscribe, reminders.getSnapshot);
  const expired = useOfflineWindow().session.expired;
  const cacheLabel = useCacheLabel(state.loadedAt);
  const [editing, setEditing] = useState<TetReminder | null>(null);
  const list = useAnimatedRef<Animated.ScrollView>();
  const shown = useRef(false);
  const linked = grant !== "none";
  const live = grant === "online";
  useFocusEffect(
    useCallback(() => {
      if (live) return followReminders();
    }, [live]),
  );
  const denied = state.status === "denied";
  const readable = linked && !denied && (live || !expired);
  const rows = readable ? state.rows : null;
  const entrusted = rows ? (state.watches?.entrusted ?? []) : [];
  const watches = rows
    ? [...(state.watches?.monitors ?? []), ...(state.watches?.releases ?? [])]
    : [];
  const disabled = !live;
  const title = gt`Reminders`;
  const status = !linked
    ? gt`Connect to give this device access to Tet.`
    : denied
      ? gt`Access denied`
      : !live
        ? rows
          ? cacheLabel
          : gt`Offline`
        : null;
  return (
    <View
      style={{ flex: 1, backgroundColor: colors.paper, paddingLeft: left, paddingRight: right }}
    >
      <Landscape>
        <Pressable
          style={styles.action}
          accessibilityLabel={gt`Back`}
          accessibilityRole="button"
          onPress={back}
        >
          <SymbolView name="chevron.left" size={20} tintColor={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text
            accessibilityRole="header"
            style={[brandHeading, { color: colors.text, fontSize: 16.25, letterSpacing: -0.52 }]}
          >
            {title}
          </Text>
          {status ? (
            <Text
              numberOfLines={1}
              style={{ color: colors.night ? "#f3f6ff" : "#243d61", fontSize: 11.75, marginTop: 3 }}
            >
              {status}
            </Text>
          ) : null}
        </View>
      </Landscape>
      <Animated.ScrollView
        ref={list}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 14,
          paddingBottom: Math.max(bottom, 12) + 12,
        }}
      >
        {!linked || denied ? (
          <Action
            label={gt`Nostreka Connect`}
            onPress={() => navigation.navigate("ConnectOnboarding")}
          />
        ) : live && state.status === "failed" ? (
          <View style={{ alignItems: "center", marginBottom: 14 }}>
            <Text accessibilityRole="alert" style={{ color: colors.danger, textAlign: "center" }}>
              {rows
                ? gt`Could not refresh reminders. This list may be out of date.`
                : gt`Could not load reminders.`}
            </Text>
            <Action label={gt`Try again`} onPress={() => void loadReminders()} />
          </View>
        ) : !rows ? (
          <Text style={{ color: colors.muted, textAlign: "center", padding: 24 }}>
            {live ? gt`Loading…` : gt`Reminders will appear here when Tet is back online.`}
          </Text>
        ) : null}
        {rows?.length === 0 && !watches.length && !entrusted.length ? (
          <Text style={{ color: colors.muted, textAlign: "center", padding: 24 }}>
            {gt`Ask Tet to remind you, do something regularly or keep an eye on something.`}
          </Text>
        ) : null}
        {entrusted.length > 0 ? (
          <>
            <Text
              accessibilityRole="header"
              style={{
                color: colors.muted,
                fontSize: 13,
                fontWeight: "600",
                marginBottom: 8,
              }}
            >
              {gt`Entrusted matters`}
            </Text>
            {entrusted.map((row) => (
              <EntrustedCard key={row.id} row={row} disabled={disabled} />
            ))}
          </>
        ) : null}
        {rows?.map((row) => (
          <ReminderCard key={row.id} row={row} disabled={disabled} onEdit={() => setEditing(row)} />
        ))}
        {watches.map((row) => (
          <WatchCard key={row.id} row={row} disabled={disabled} />
        ))}
        {rows && state.quiet ? (
          <View
            onLayout={(event) => {
              if (route.params?.section !== "quiet-hours" || shown.current) return;
              shown.current = true;
              list.current?.scrollTo({
                y: event.nativeEvent.layout.y,
                animated: false,
              });
            }}
          >
            <QuietHours hours={state.quiet} disabled={disabled} />
          </View>
        ) : null}
        {rows && state.background ? (
          <BackgroundWork settings={state.background} disabled={disabled} />
        ) : null}
        {linked && lookupOff !== undefined ? (
          <DecisionLookup off={lookupOff} disabled={disabled} />
        ) : null}
      </Animated.ScrollView>
      {editing ? (
        <TetReminderEditor
          key={editing.id}
          row={editing}
          live={live}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </View>
  );
}

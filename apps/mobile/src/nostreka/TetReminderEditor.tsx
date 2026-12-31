import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { weekdayShortLabel } from "@t3tools/client-runtime/weekday-label";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Sheet } from "../components/ui/Sheet";
import { ThemedSwitch } from "../components/ui/ThemedSwitch";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useLandscapeColors } from "./Landscape";
import { callStatus, changeReminder, type TetReminder } from "./reminders";
import { Action, styles } from "./TetControls";
import { isTetRejection } from "./tetClient";

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

/** A wall time on a day without a clock change, which is what the native picker and formatter read. */
export function wallTime(time: string) {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return new Date(2000, 0, 1, hours, minutes);
}

export const clockTime = (date: Date) =>
  [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");

export function Toggle({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const colors = useLandscapeColors();
  return (
    <View style={[styles.actions, { gap: 12, minHeight: 44 }]}>
      <Text style={{ color: colors.text, fontSize: 16, flex: 1 }}>{label}</Text>
      <ThemedSwitch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        style={{ alignSelf: "center" }}
        onValueChange={onChange}
      />
    </View>
  );
}

export function DateField({
  label,
  mode,
  value,
  disabled,
  onChange,
}: {
  label: string;
  mode: "date" | "time";
  value: Date;
  disabled: boolean;
  onChange: (value: Date) => void;
}) {
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const shown =
    mode === "date"
      ? value.toLocaleDateString(locale, { dateStyle: "medium" })
      : value.toLocaleTimeString(locale, { timeStyle: "short" });
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${shown}`}
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => setOpen(!open)}
        style={[styles.actions, { gap: 12, minHeight: 44, opacity: disabled ? 0.6 : 1 }]}
      >
        <Text style={{ color: colors.text, fontSize: 16 }}>{label}</Text>
        <Text style={{ color: colors.accent, fontSize: 16, fontWeight: "600" }}>{shown}</Text>
      </Pressable>
      {open && !disabled ? (
        <DateTimePicker
          value={value}
          mode={mode}
          display={Platform.OS === "ios" ? "spinner" : "default"}
          themeVariant={colors.night ? "dark" : "light"}
          onDismiss={() => setOpen(false)}
          onValueChange={(_, selected) => {
            // Android shows a dialog that closes on pick; iOS stays inline.
            if (Platform.OS === "android") setOpen(false);
            onChange(selected);
          }}
        />
      ) : null}
    </View>
  );
}

export function Field({
  label,
  ...props
}: { label: string } & Pick<
  React.ComponentProps<typeof TextInput>,
  | "value"
  | "onChangeText"
  | "editable"
  | "multiline"
  | "maxLength"
  | "autoFocus"
  | "autoCapitalize"
  | "autoCorrect"
  | "keyboardType"
  | "returnKeyType"
  | "onSubmitEditing"
  | "style"
>) {
  const colors = useLandscapeColors();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        style={[
          styles.input,
          {
            backgroundColor: colors.quiet,
            borderColor: colors.rim,
            borderWidth: 1,
            color: colors.text,
          },
          props.style,
        ]}
      />
    </View>
  );
}

function validTimeZone(timeZone: string) {
  try {
    return Boolean(timeZone && new Intl.DateTimeFormat("en", { timeZone }));
  } catch {
    return false;
  }
}

export function TetReminderEditor({
  row,
  live,
  onClose,
}: {
  /** The reminder as it was when the editor opened; its revision guards newer edits. */
  row: TetReminder;
  live: boolean;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const { repeat } = row;
  const isTask = row.task !== undefined;
  const [title, setTitle] = useState(row.title);
  const [task, setTask] = useState(row.task ?? "");
  const [onlyNews, setOnlyNews] = useState(row.onlyNews === true);
  const [exception, setException] = useState(row.duringQuietHours === true);
  const [at, setAt] = useState(row.at);
  const [time, setTime] = useState(repeat?.time ?? "");
  const [days, setDays] = useState(repeat?.days ?? []);
  const [zone, setZone] = useState(repeat?.timeZone ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const timeZone = zone.trim();
    const problem =
      !title.trim() || (isTask && !task.trim())
        ? gt`Enter a message and schedule.`
        : repeat && !days.length
          ? gt`Choose a weekday.`
          : repeat && !validTimeZone(timeZone)
            ? gt`Enter a valid time zone, e.g. Europe/Warsaw.`
            : !repeat && Date.parse(at) <= Date.now()
              ? gt`Choose a date and time in the future.`
              : null;
    setError(problem);
    if (problem) return;
    setSaving(true);
    const edit = {
      title: title.trim(),
      duringQuietHours: exception,
      ...(isTask ? { task: task.trim(), onlyNews } : {}),
      ...(repeat ? { repeat: { time, timeZone, days: [...days].sort((a, b) => a - b) } } : { at }),
    };
    try {
      await changeReminder(row, "edit", edit);
      onClose();
    } catch (cause) {
      const status = callStatus(cause);
      setError(
        status === 409 || status === 404
          ? gt`This reminder changed in the meantime. Close the editor and open it again to see the latest version.`
          : // The other reasons for a 400 are checked above.
            status === 400 && !isTask && !exception
            ? gt`This time may fall in quiet hours. Choose another time or allow this reminder during quiet hours.`
            : isTetRejection(cause)
              ? gt`Tet rejected this request.`
              : gt`Could not confirm the action. Try again.`,
      );
      setSaving(false);
    }
  };

  const date = new Date(at);
  return (
    <Sheet
      title={isTask ? gt`Edit task` : gt`Edit reminder`}
      onClose={onClose}
      dismissDisabled={saving}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        // On iOS a sheet reports each touch twice. With "handled", the second one takes the tap away
        // from the button while the keyboard is open.
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, gap: 14 }}
      >
        <Field
          label={isTask ? gt`Name` : gt`Reminder`}
          multiline={!isTask}
          maxLength={4000}
          editable={!saving}
          value={title}
          onChangeText={setTitle}
        />
        {isTask ? (
          <Field
            label={gt`What to do`}
            multiline
            maxLength={8000}
            editable={!saving}
            value={task}
            onChangeText={setTask}
            style={{ minHeight: 160, maxHeight: 280, textAlignVertical: "top" }}
          />
        ) : null}
        {repeat ? (
          <>
            <DateField
              label={gt({ context: "time of day" })`Time`}
              mode="time"
              value={wallTime(time)}
              disabled={saving}
              onChange={(value) => setTime(clockTime(value))}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {WEEKDAYS.map((day) => {
                const checked = days.includes(day);
                return (
                  <Pressable
                    key={day}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked, disabled: saving }}
                    disabled={saving}
                    onPress={() =>
                      setDays(checked ? days.filter((other) => other !== day) : [...days, day])
                    }
                    style={[
                      styles.action,
                      {
                        borderRadius: 12,
                        borderWidth: 1,
                        paddingHorizontal: 4,
                        borderColor: checked ? colors.accent : colors.rim,
                        backgroundColor: checked ? colors.surface : colors.quiet,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: checked ? colors.accent : colors.muted,
                        fontWeight: checked ? "600" : "400",
                      }}
                    >
                      {weekdayShortLabel(day % 7, locale)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Field
              label={gt`Time zone`}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={160}
              editable={!saving}
              value={zone}
              onChangeText={setZone}
            />
          </>
        ) : (
          (["date", "time"] as const).map((mode) => (
            <DateField
              key={mode}
              label={mode === "date" ? gt`Date` : gt({ context: "time of day" })`Time`}
              mode={mode}
              value={date}
              disabled={saving}
              onChange={(value) => setAt(value.toISOString())}
            />
          ))
        )}
        {isTask ? (
          <Toggle
            label={gt`Only tell me when there is something new`}
            value={onlyNews}
            disabled={saving}
            onChange={setOnlyNews}
          />
        ) : null}
        <Toggle
          label={
            isTask
              ? gt`Notify my phone during quiet hours`
              : gt`Allow this reminder during quiet hours`
          }
          value={exception}
          disabled={saving}
          onChange={setException}
        />
        {error ? (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {error}
          </Text>
        ) : null}
        {live ? null : (
          <Text style={{ color: colors.muted }}>{gt`Reconnect to save your changes.`}</Text>
        )}
        <View style={[styles.actions, { justifyContent: "flex-end" }]}>
          <Action
            label={saving ? gt`Saving…` : gt`Save`}
            disabled={!live || saving}
            onPress={() => void save()}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}

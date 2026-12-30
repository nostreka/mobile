import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { useLandscapeColors } from "./Landscape";
import { OptionMark } from "./QuickAnswer";
import { callStatus } from "./reminders";
import { Action } from "./TetControls";
import { Heading, TetPage, useTetRead } from "./TetPage";
import { nostrekaTetClient as tet } from "./tetClient";
import { useThreadSpaces } from "./useReading";

const LEVELS = [
  {
    id: "cautious",
    name: msg({ context: "how much agents decide on their own" })`Cautious`,
    hint: msg("They ask before changing anything that already works."),
  },
  {
    id: "balanced",
    name: msg({ context: "how much agents decide on their own" })`Balanced`,
    hint: msg(
      "They do everyday work on their own. They ask about access and rolling changes back.",
    ),
  },
  {
    id: "high",
    name: msg({ context: "how much agents decide on their own" })`High`,
    hint: msg("They come to you only with what they can’t solve and with important decisions."),
  },
] as const;
type Level = (typeof LEVELS)[number]["id"];

const ASK = msg({ context: "what agents do before a change" })`Ask`;
const ACT = msg({ context: "what agents do instead of asking" })`Do it themselves`;
const ITEMS = [
  {
    id: "configuration",
    name: msg("Configuration and restarts"),
    hint: msg("Settings, updates and short interruptions of services."),
    choices: { ask: ASK, act: ACT },
  },
  {
    id: "access",
    name: msg("Accounts and access"),
    hint: msg("Only for your own people, computers and services."),
    choices: { ask: ASK, act: ACT },
  },
  {
    id: "repair",
    name: msg("When something breaks"),
    hint: msg("They roll back only without losing data, and always let you know."),
    choices: {
      wait: msg({ context: "what agents do when something breaks" })`Tell you and wait`,
      repair: msg({
        context: "what agents do when something breaks",
      })`Repair it, ask before rolling back`,
      rollback: msg({
        context: "what agents do when something breaks",
      })`Repair it, roll back if that fails`,
    },
  },
  {
    id: "details",
    name: msg("Details of look and behavior"),
    hint: msg("Small things you haven’t settled. They always ask about bigger changes."),
    choices: {
      ask: ASK,
      choose: msg({
        context: "what agents do instead of asking",
      })`Choose themselves and tell you what they chose`,
    },
  },
  {
    id: "acceptance",
    name: msg("Finished tasks"),
    hint: msg("Agents check the result in every case."),
    choices: {
      all: msg({ context: "finished tasks" })`You accept all of them`,
      marked: msg({ context: "finished tasks" })`You accept only marked ones`,
    },
  },
  {
    id: "report",
    name: msg("Report on what changed"),
    hint: msg("One message, only when something changed."),
    choices: {
      off: msg({ context: "how often a report comes" })`No report`,
      daily: msg({ context: "how often a report comes" })`Once a day`,
    },
  },
] as const;

type Items = Readonly<Record<string, string>>;

interface AutonomySettings {
  readonly level: Level;
  /** What applies: the level's values with the person's own choices. */
  readonly items: Items;
  /** The items that differ from the level. */
  readonly changed: ReadonlyArray<string>;
  /** Spaces with a level of their own. */
  readonly spaces: Readonly<Record<string, Level>>;
  readonly levels: Readonly<Record<Level, Items>>;
}

/** A new level drops the single choices. Null returns a Space to what applies everywhere. */
type AutonomyChange =
  | { readonly level: Level }
  | { readonly items: Items }
  | { readonly spaces: Readonly<Record<string, Level | null>> };

/** What a change makes of the settings, shown until the home answers. */
function applied(settings: AutonomySettings, change: AutonomyChange): AutonomySettings {
  if ("level" in change)
    return { ...settings, level: change.level, items: settings.levels[change.level], changed: [] };
  if ("items" in change) {
    const items = { ...settings.items, ...change.items };
    const standard = settings.levels[settings.level];
    return {
      ...settings,
      items,
      changed: Object.keys(items).filter((id) => items[id] !== standard[id]),
    };
  }
  const spaces = Object.entries({ ...settings.spaces, ...change.spaces });
  return {
    ...settings,
    spaces: Object.fromEntries(spaces.flatMap(([id, level]) => (level ? [[id, level]] : []))),
  };
}

/** Whether the home holds what a change asked for. A level also needs its single choices gone. */
function holds(settings: AutonomySettings, change: AutonomyChange) {
  if ("level" in change) return settings.level === change.level && !settings.changed.length;
  if ("items" in change)
    return Object.entries(change.items).every(([id, value]) => settings.items[id] === value);
  return Object.entries(change.spaces).every(
    ([id, level]) => (settings.spaces[id] ?? null) === level,
  );
}

const read = (signal?: AbortSignal) =>
  tet.call<AutonomySettings>("autonomySettings", "personal", {}, signal);

function NotSaved() {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <Text accessibilityRole="alert" style={{ color: colors.danger, paddingBottom: 10 }}>
      {gt`Could not save the change. Try again.`}
    </Text>
  );
}

function LevelCard({
  name,
  hint,
  standard,
  checked,
  disabled,
  onPress,
}: {
  name: string;
  hint: string;
  standard: boolean;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const tag = gt({ context: "the level that applies until the person picks one" })`default`;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={standard ? `${name}, ${tag}` : name}
      accessibilityHint={hint}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: 12,
        padding: 14,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: checked ? colors.accent : colors.rim,
        backgroundColor: pressed || checked ? colors.surface : colors.quiet,
      })}
    >
      <OptionMark selected={checked} multiple={false} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
          {name}
          {standard ? (
            <Text
              style={{ color: colors.muted, fontSize: 13, fontWeight: "400" }}
            >{`  ${tag}`}</Text>
          ) : null}
        </Text>
        <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 19 }}>{hint}</Text>
      </View>
    </Pressable>
  );
}

function ChoiceRow({
  label,
  hint,
  value,
  options,
  accented,
  disabled,
  failed,
  onPick,
}: {
  label: string;
  hint?: string;
  value: string;
  options: ReadonlyArray<readonly [id: string, name: string]>;
  accented: boolean;
  disabled: boolean;
  failed: boolean;
  onPick: (id: string) => void;
}) {
  const colors = useLandscapeColors();
  // A newer home can hold a value this version does not know.
  const shown = options.find(([id]) => id === value)?.[1] ?? value;
  const items: AppBarMenuItem[] = options.map(([id, title]) => ({
    id,
    title,
    selected: id === value,
    disabled,
    onPress: () => {
      if (id !== value) onPick(id);
    },
  }));
  return (
    <View style={{ borderBottomColor: colors.line, borderBottomWidth: 1 }}>
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={[label, shown, hint].filter(Boolean).join(", ")}
        title={label}
        actions={menuActionsFromAppBarItems(items)}
        onPressAction={({ nativeEvent }) => findAppBarMenuItem(items, nativeEvent.event)?.onPress()}
      >
        <View
          style={{
            minHeight: 48,
            justifyContent: "center",
            paddingVertical: 10,
            gap: 3,
          }}
        >
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{label}</Text>
          {hint ? (
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{hint}</Text>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text
              style={{ color: accented ? colors.accent : colors.text, fontSize: 15, flexShrink: 1 }}
            >
              {shown}
            </Text>
            <SymbolView
              name="chevron.down"
              size={12}
              tintColor={accented ? colors.accent : colors.muted}
            />
          </View>
        </View>
      </Menu>
      {failed ? <NotSaved /> : null}
    </View>
  );
}

export function TetAutonomyScreen() {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const { spaces } = useThreadSpaces();
  const { last, lastError, status, reload } = useTetRead(read, true);
  const [saved, setSaved] = useState<{
    from: AutonomySettings | undefined;
    settings: AutonomySettings;
  }>();
  const [pending, setPending] = useState<AutonomyChange>();
  /** A change nobody confirmed, at an item, a Space or "level". */
  const [unsaved, setUnsaved] = useState<{ at: string; change: AutonomyChange }>();
  const known = last && saved?.from === last ? saved.settings : last;
  // The home can answer again only later, and then it may have kept the change after all.
  if (unsaved && known && holds(known, unsaved.change)) setUnsaved(undefined);
  const failed = unsaved?.at;
  const settings = known && pending ? applied(known, pending) : known;
  const refused = callStatus(lastError);
  const outdated = !last && !!refused && refused >= 400 && refused < 500;
  const disabled = pending !== undefined || status !== null;
  const save = async (at: string, change: AutonomyChange) => {
    setPending(change);
    setUnsaved(undefined);
    try {
      const answer = await tet.call<AutonomySettings>("autonomySettings", "personal", {
        ...change,
      });
      setSaved({ from: last, settings: answer });
    } catch {
      // An answer can get lost after the home saved the change, so ask before calling it failed.
      const kept = await read().catch(() => undefined);
      if (kept) setSaved({ from: last, settings: kept });
      setUnsaved({ at, change });
    }
    setPending(undefined);
    reload();
  };
  const custom = settings ? settings.changed.length > 0 : false;
  const base = LEVELS.find(({ id }) => id === settings?.level);
  const baseName = base ? m(base.name) : "";
  return (
    <TetPage title={gt`Agent autonomy`}>
      {outdated ? (
        <Text style={{ color: colors.muted, lineHeight: 20 }}>
          {gt`Update Nostreka AI on the computer where Tet runs to set this here.`}
        </Text>
      ) : (
        status
      )}
      {settings ? (
        <>
          <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
            {gt`When the caretaker and agents should come to you, and what they handle on their own. Tet reaches out as before.`}
          </Text>
          <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
            {LEVELS.map(({ id, name, hint }) => (
              <LevelCard
                key={id}
                name={m(name)}
                hint={m(hint)}
                standard={id === "balanced"}
                checked={!custom && settings.level === id}
                disabled={disabled}
                onPress={() => {
                  if (custom || settings.level !== id) void save("level", { level: id });
                }}
              />
            ))}
          </View>
          {failed === "level" ? <NotSaved /> : null}
          {custom ? (
            <View accessibilityLiveRegion="polite">
              <Text style={{ color: colors.text, lineHeight: 20 }}>
                {gt`Your own settings based on “${{ level: baseName }}”.`}
              </Text>
              <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
                <Action
                  label={gt({ context: "verb, returns to the chosen level" })`Go back to it`}
                  disabled={disabled}
                  onPress={() => void save("level", { level: settings.level })}
                />
              </View>
            </View>
          ) : null}
          <View>
            <Heading>{gt`What this means`}</Heading>
            {ITEMS.map(({ id, name, hint, choices }) => (
              <ChoiceRow
                key={id}
                label={m(name)}
                hint={m(hint)}
                value={settings.items[id] ?? ""}
                options={Object.entries(choices).map(([value, title]) => [value, m(title)])}
                accented={settings.changed.includes(id)}
                disabled={disabled}
                failed={failed === id}
                onPick={(value) => void save(id, { items: { [id]: value } })}
              />
            ))}
          </View>
          <View style={{ gap: 8 }}>
            <Heading>{gt`Always ask`}</Heading>
            <Text
              style={{
                color: colors.text,
                lineHeight: 21,
                paddingVertical: 4,
                paddingLeft: 12,
                borderLeftWidth: 3,
                borderLeftColor: colors.question,
              }}
            >
              {gt`Before they spend money, delete the only copy of data, write to someone in your name, let in an outsider or risk you losing access.`}
            </Text>
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
              {gt`These are instructions for agents. Permissions on a computer are set separately.`}
            </Text>
          </View>
          {spaces.length ? (
            <View>
              <Heading>{gt`Exceptions in Spaces`}</Heading>
              {spaces.map(({ id, name }) => (
                <ChoiceRow
                  key={id}
                  label={name ?? id}
                  value={settings.spaces[id] ?? "everywhere"}
                  options={[
                    [
                      "everywhere",
                      gt({ context: "how much agents decide in this Space" })`Same as everywhere`,
                    ],
                    ...LEVELS.map((level) => [level.id, m(level.name)] as const),
                  ]}
                  accented={settings.spaces[id] !== undefined}
                  disabled={disabled}
                  failed={failed === id}
                  onPick={(value) =>
                    void save(id, {
                      spaces: { [id]: LEVELS.find((level) => level.id === value)?.id ?? null },
                    })
                  }
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </TetPage>
  );
}

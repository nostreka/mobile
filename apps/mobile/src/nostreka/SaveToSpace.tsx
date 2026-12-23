import { useNavigation } from "@react-navigation/native";
import { displaySpaceName } from "../i18n/spaceName";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { useLandscapeColors } from "./Landscape";
import {
  fileErrorStatus,
  isUploadUnconfirmed,
  saveTargets,
  saveToSpace,
  undoSpaceSave,
  type SavedSpaceFile,
  type SaveSource,
  type SpaceSave,
} from "./spaceFiles";
import { Action } from "./TetControls";
import { isSpace, nostrekaTetClient as tet, type TetSpace } from "./tetClient";

const canSave = () => {
  const { grant, catalog } = tet.getSnapshot();
  return grant === "online" && !!catalog?.spaces.some((space) => isSpace(space) && !space.archived);
};

/** Puts a reply or one of its attachments into a Space's files. */
export function SaveToSpace({
  items,
  source,
}: {
  items: () => readonly SpaceSave[];
  source: SaveSource;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const available = useSyncExternalStore(tet.subscribe, canSave);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ file: SavedSpaceFile; space: string } | null>(null);
  if (!available && !saved) return null;
  const title = gt`Save to a Space`;
  const save = async (item: SpaceSave, space: TetSpace) => {
    const name = displaySpaceName(space, gt) ?? space.id;
    setBusy(true);
    try {
      const file = await saveToSpace(space.id, item, new AbortController().signal);
      setSaved({ file, space: name });
    } catch (error) {
      Dialog.alert(
        gt`Could not save to ${{ space: name }}`,
        isUploadUnconfirmed(error)
          ? gt`The computer didn’t confirm it. Check the Space’s files before you try again.`
          : gt`Try again.`,
      );
    }
    setBusy(false);
  };
  const undo = async (file: SavedSpaceFile) => {
    setBusy(true);
    try {
      await undoSpaceSave(file);
      setSaved(null);
    } catch (error) {
      const changed = fileErrorStatus(error) === 409;
      Dialog.alert(
        gt`Could not undo`,
        changed ? gt`The file changed after it was saved, so it was kept.` : gt`Try again.`,
      );
    }
    setBusy(false);
  };
  const chooseSpace = (item: SpaceSave) => {
    // Read on press, not subscribed: a conversation mounts this in every message.
    const { spaces, automatic } = saveTargets(tet.getSnapshot().catalog, source);
    if (automatic) void save(item, automatic);
    else
      void Dialog.choose(
        title,
        spaces.map((space) => ({
          text: displaySpaceName(space, gt) ?? space.id,
          onPress: () => void save(item, space),
        })),
      );
  };
  const start = () => {
    const choices = items();
    const [only] = choices;
    if (only && choices.length === 1) chooseSpace(only);
    else
      void Dialog.choose(
        title,
        choices.map((item) => ({ text: item.name, onPress: () => chooseSpace(item) })),
      );
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={start}
        hitSlop={{ top: 6, bottom: 6 }}
        style={{
          width: 44,
          height: 32,
          alignItems: "center",
          justifyContent: "center",
          opacity: busy ? 0.4 : 1,
        }}
      >
        <SymbolView
          name={saved ? "checkmark" : "folder.badge.plus"}
          size={14}
          tintColor={saved ? colors.accent : colors.muted}
        />
      </Pressable>
      {saved ? (
        <>
          <Pressable
            accessibilityRole="link"
            onPress={() => navigation.navigate("SpaceFiles", { spaceId: saved.file.spaceId })}
            hitSlop={{ top: 6, bottom: 6 }}
            style={{ minHeight: 32, justifyContent: "center", flexShrink: 1 }}
          >
            <Text
              accessibilityLiveRegion="polite"
              numberOfLines={1}
              style={{ color: colors.accent, fontSize: 12, fontWeight: "500" }}
            >
              {gt`Saved in ${{ space: saved.space }}`}
            </Text>
          </Pressable>
          <Action label={gt`Undo`} disabled={busy} onPress={() => void undo(saved.file)} />
        </>
      ) : null}
    </View>
  );
}

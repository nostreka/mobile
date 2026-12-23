import { useGT } from "gt-react-native";
import { Pressable, Text, TextInput, View } from "react-native";
import { COMPOSER_BOTTOM_GUTTER, useComposerBottomInset } from "../components/ComposerSurface";
import { ComposerActionButton } from "../components/ComposerToolbar";
import { SymbolView } from "../components/ui/AppSymbol";
import { useLandscapeColors } from "./Landscape";
import { styles } from "./TetControls";
import { matterDraftKey, nostrekaTetClient as tet, type TetMatter } from "./tetClient";
import { useMatterActions } from "./useMatterActions";

/** Takes the place of Tet's composer while the person writes to a finished helper. */
export function TetFollowUp({
  matter,
  current,
  threadId,
  disabled,
  onClose,
}: {
  /** The helper as it was when the person started writing. */
  matter: TetMatter;
  current: TetMatter | undefined;
  threadId: string;
  disabled: boolean;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const bottomInset = useComposerBottomInset();
  const { key, draft, sending, blocked, send, delivery } = useMatterActions({
    threadId,
    matter,
    disabled,
    onSent: () => {
      if (!tet.getDraft(matterDraftKey(threadId, matter)).text.trim()) onClose();
    },
  });
  const stale =
    !current ||
    current.added ||
    current.runId !== matter.runId ||
    !!current.request ||
    current.stopping ||
    current.state !== "done";
  return (
    <View
      style={{
        marginBottom: bottomInset + COMPOSER_BOTTOM_GUTTER,
        marginHorizontal: 11,
        marginTop: 7,
        backgroundColor: colors.quiet,
        borderWidth: 1.5,
        borderRadius: 24,
        borderColor: colors.accent,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          marginHorizontal: 14,
          borderBottomWidth: 1,
          borderColor: colors.line,
        }}
      >
        <SymbolView name="arrow.uturn.backward" size={14} tintColor={colors.accent} />
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: colors.accent, fontSize: 13, fontWeight: "600" }}
        >
          {matter.title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Back to Tet`}
          onPress={onClose}
          style={[styles.action, { marginEnd: -12 }]}
        >
          <SymbolView name="xmark" size={14} tintColor={colors.muted} />
        </Pressable>
      </View>
      {delivery ? <View style={{ paddingHorizontal: 14, paddingTop: 8 }}>{delivery}</View> : null}
      {stale && !sending && !draft.pendingMatter ? (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.danger, fontSize: 13, paddingHorizontal: 14, paddingTop: 8 }}
        >
          {gt`The conversation changed. Reopen it before sending.`}
        </Text>
      ) : null}
      <View style={[styles.actions, { alignItems: "flex-end", paddingEnd: 2 }]}>
        <TextInput
          autoFocus
          multiline
          accessibilityLabel={matter.title || gt`Reply to the helper…`}
          editable={!sending && !draft.pendingMatter}
          placeholder={gt`Write a message…`}
          placeholderTextColor={colors.muted}
          value={draft.text}
          onChangeText={(value) => tet.setText(value, key)}
          style={[styles.input, { flex: 1, color: colors.text }]}
        />
        <ComposerActionButton
          accessibilityLabel={gt`Send`}
          icon="arrow.up"
          variant="primary"
          disabled={blocked || stale || !draft.text.trim()}
          onPress={() => void send({ text: draft.text.trim() })}
        />
      </View>
    </View>
  );
}

import { part, plural, useGT } from "gt-react-native";
import { Text, View } from "react-native";
import { Menu } from "../components/ui/Menu";
import { SymbolView } from "../components/ui/AppSymbol";
import { displaySpaceName } from "../i18n/spaceName";
import type { FileScope } from "./fileSearch";
import { useLandscapeColors } from "./Landscape";
import { Action, styles, targetSize } from "./TetControls";
import type { TetThreadRef } from "./tetClient";
import type { useFileSearch } from "./useFileSearch";
import { useThreadSpaces } from "./useReading";

export function FileScopeBar({
  root,
  spaceId,
  path,
  thread,
  scope,
  change,
  search,
}: {
  root: string;
  spaceId: string;
  path: string;
  thread: TetThreadRef | undefined;
  scope: FileScope;
  change: (scope: FileScope) => void;
  search: ReturnType<typeof useFileSearch> | null;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { findSpace, projectsOf } = useThreadSpaces();
  const name = (id: string) => displaySpaceName(findSpace(id), gt) ?? gt`Files`;
  const options: { label: string; value: FileScope }[] = [
    { label: name(root), value: { kind: "space" } },
    ...(thread
      ? [{ label: gt`This conversation`, value: { kind: "thread" as const, thread } }]
      : []),
    ...(path ? [{ label: path, value: { kind: "folder" as const, id: spaceId, path } }] : []),
    ...projectsOf(root).map(({ id }) => ({
      label: name(id),
      value: { kind: "project" as const, id },
    })),
    { label: gt`All Spaces`, value: { kind: "everywhere" } },
  ];
  const selected = options.findIndex(
    ({ value }) =>
      value.kind === scope.kind &&
      (value.kind !== "project" || (scope.kind === "project" && value.id === scope.id)),
  );
  const label = options[selected]?.label ?? name(root);
  const { ocrPages = 0, blankPages = 0 } = search?.page.content ?? {};
  const gaps = new Set(
    search?.page.gaps.map((gap) => {
      if (gap.earlier) return gt`Earlier messages in this conversation`;
      const source = {
        folder: gt`Folders`,
        library: gt`Saved files`,
        messages: gt`Messages`,
        content: gt`Document text`,
      }[gap.source];
      return `${source} · ${gap.computer ?? name(gap.spaceId)}`;
    }),
  );
  return (
    <View>
      <View style={[styles.buttons, { justifyContent: "space-between" }]}>
        <Menu
          style={{ maxWidth: "100%" }}
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Search in ${{ place: label }}`}
          actions={options.map((option, i) => ({
            id: String(i),
            title: option.label,
            state: i === selected ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent }) => {
            const option = options[Number(nativeEvent.event)];
            if (option) change(option.value);
          }}
        >
          <View
            style={{ flexDirection: "row", alignItems: "center", minHeight: targetSize, gap: 6 }}
          >
            <Text style={{ color: colors.text, flexShrink: 1, fontWeight: "600" }}>{label}</Text>
            <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
          </View>
        </Menu>
        {scope.kind === "everywhere" ? null : scope.kind === "space" ? (
          <Action label={gt`Search all Spaces`} onPress={() => change({ kind: "everywhere" })} />
        ) : (
          <Action label={gt`Search this Space`} onPress={() => change({ kind: "space" })} />
        )}
      </View>
      {search?.busy ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: colors.muted }}
        >{gt`Searching…`}</Text>
      ) : null}
      {ocrPages ? (
        <Text style={{ color: colors.muted }}>
          {gt`${plural(
            { count: ocrPages },
            {
              one: part`${{ count: ocrPages }} page from a scan or photo was read with OCR, which can miss words.`,
              other: part`${{ count: ocrPages }} pages from scans and photos were read with OCR, which can miss words.`,
            },
          )}`}
        </Text>
      ) : null}
      {blankPages ? (
        <Text style={{ color: colors.muted }}>
          {gt`${plural(
            { count: blankPages },
            {
              one: part`${{ count: blankPages }} page has no readable text.`,
              other: part`${{ count: blankPages }} pages have no readable text.`,
            },
          )}`}
        </Text>
      ) : null}
      {search?.incomplete ? (
        <View style={{ alignItems: "flex-start" }}>
          {search.unseen.length ? (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
              {gt`These Spaces aren’t visible from here (${{ spaces: search.unseen.map(name).join(", ") }}). Open each one to search it.`}
            </Text>
          ) : null}
          {search.retry ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: colors.muted }}
            >{gt`Some sources couldn’t be searched.`}</Text>
          ) : null}
          {[...gaps].map((gap) => (
            <Text key={gap} style={{ color: colors.muted }}>
              {gap}
            </Text>
          ))}
          {search.retry ? <Action label={gt`Try again`} onPress={search.retry} /> : null}
        </View>
      ) : null}
    </View>
  );
}

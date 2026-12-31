import { StackActions, useNavigation } from "@react-navigation/native";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { LibraryPicker, type LibraryTarget } from "../../nostreka/LibraryPicker";
import { nostrekaTetClient as tet } from "../../nostreka/tetClient";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { useComposerCamera } from "./ComposerCamera";

const MEDIA_MENU_ACTIONS: MenuAction[] = [
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "photos", title: msg("Photo Library"), image: "photo" },
];
const FILES_MENU_ACTION: MenuAction = { id: "files", title: msg("Choose Files"), image: "folder" };

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly library?: LibraryTarget | undefined;
  readonly supportsFiles?: boolean;
  readonly children?: ReactNode;
  readonly onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles?: () => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const { camera, captureMedia } = useComposerCamera();
  const label = props.children ? gt`Add image` : gt`Add attachment`;
  const button = props.children ?? (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      disabled={props.disabled}
    >
      <SymbolView
        name="plus"
        size={Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  const navigation = useNavigation();
  const searchable = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.fileSearchVersion === 1,
  );
  const [picking, setPicking] = useState(false);
  const enabled = useSyncExternalStore(tet.subscribe, () => {
    const { catalog, grant } = tet.getSnapshot();
    return (
      props.library &&
      grant === "online" &&
      (catalog?.fileSearchVersion === 1 ||
        ((props.library.draftKey === undefined || props.library.canReuse !== false) &&
          catalog?.fileDeliveryVersion === 1 &&
          catalog.files?.some(
            (file) =>
              file.spaceId === props.library?.spaceId && file.fileRef?.delivery === "confirmed",
          )))
    );
  });
  const library = enabled && !props.disabled ? props.library : undefined;
  const actions = [
    ...MEDIA_MENU_ACTIONS,
    ...(props.supportsFiles && props.onPickFiles ? [FILES_MENU_ACTION] : []),
    ...(library ? [{ id: "library", title: msg("From Files"), image: "doc" }] : []),
  ];

  return (
    <>
      {camera}
      {picking && library ? (
        <LibraryPicker
          key={JSON.stringify(library)}
          target={library}
          close={() => setPicking(false)}
        />
      ) : null}
      {props.disabled ? (
        button
      ) : (
        <Menu
          accessible
          accessibilityLabel={label}
          accessibilityRole="button"
          actions={actions.map((action) => ({
            ...action,
            title: m(
              action.id === "camera" && props.supportsFiles
                ? msg("Take Photo or Video")
                : action.title,
            ),
          }))}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "camera") {
              void props.onPickMedia({ captureMedia });
            } else if (nativeEvent.event === "photos") {
              void props.onPickMedia("library");
            } else if (nativeEvent.event === "library") {
              if (searchable && library)
                navigation.dispatch(
                  StackActions.push("SpaceFiles", { spaceId: library.spaceId, picker: library }),
                );
              else setPicking(true);
            } else if (nativeEvent.event === "files") {
              void props.onPickFiles?.();
            }
          }}
        >
          {button}
        </Menu>
      )}
    </>
  );
}

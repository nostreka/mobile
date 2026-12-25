import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { SelectableMarkdownText } from "../native/SelectableMarkdownText";
import { useLandscapeColors } from "./Landscape";
import { useTaskLinkStages } from "./useMessageTaskLinks";
import { useOpenTetLink } from "./useOpenTetLink";

export function TetMarkdown({
  text,
  user = false,
  bubble = false,
  streaming = false,
  spaceId,
  document,
}: {
  text: string;
  user?: boolean;
  /** Sits on the person's own bubble. Code blocks keep their own background, as on the desktop. */
  bubble?: boolean;
  /** While streaming, leave task links untouched until the message settles. */
  streaming?: boolean;
  /** The Space whose documents a relative link names. */
  spaceId?: string;
  /** The document this text comes from, which its relative links start at. */
  document?: string;
}) {
  const colors = useLandscapeColors();
  const { nativeTextStyle } = useMarkdownPreviewStyles();
  const openLink = useOpenTetLink(spaceId, document);
  const rendered = useTaskLinkStages(text, streaming);
  return (
    <SelectableMarkdownText
      markdown={rendered}
      userMessage={user}
      preserveSoftBreaks={user}
      textStyle={{
        ...nativeTextStyle,
        color: colors.text,
        strongColor: colors.text,
        linkColor: colors.accent,
        codeBackgroundColor: colors.surface,
        codeBlockBackgroundColor: colors.surface,
        ...(bubble
          ? {
              color: colors.bubbleText,
              strongColor: colors.bubbleText,
              mutedColor: colors.bubbleText,
              linkColor: colors.bubbleText,
              inlineCodeColor: colors.bubbleText,
              fileTextColor: colors.bubbleText,
              quoteMarkerColor: colors.bubbleText,
              dividerColor: colors.bubbleText,
              codeBackgroundColor: "rgba(255, 255, 255, 0.18)",
            }
          : null),
      }}
      onLinkPress={(href) => void openLink(href)}
    />
  );
}

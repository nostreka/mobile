import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { tryOpenWebLink } from "../lib/openExternalUrl";
import { SelectableMarkdownText } from "../native/SelectableMarkdownText";
import { useLandscapeColors } from "./Landscape";

export function TetMarkdown({
  text,
  user = false,
  bubble = false,
}: {
  text: string;
  user?: boolean;
  /** Sits on the person's own bubble, where everything takes its text colour. */
  bubble?: boolean;
}) {
  const colors = useLandscapeColors();
  const { nativeTextStyle } = useMarkdownPreviewStyles();
  return (
    <SelectableMarkdownText
      markdown={text}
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
              codeColor: colors.bubbleText,
              fileTextColor: colors.bubbleText,
              quoteMarkerColor: colors.bubbleText,
              dividerColor: colors.bubbleText,
              codeBackgroundColor: "rgba(255, 255, 255, 0.18)",
              codeBlockBackgroundColor: "rgba(255, 255, 255, 0.14)",
            }
          : null),
      }}
      onLinkPress={(href) => void tryOpenWebLink(href)}
    />
  );
}

import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { tryOpenWebLink } from "../lib/openExternalUrl";
import { SelectableMarkdownText } from "../native/SelectableMarkdownText";
import { useLandscapeColors } from "./Landscape";

export function TetMarkdown({ text, user = false }: { text: string; user?: boolean }) {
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
      }}
      onLinkPress={(href) => void tryOpenWebLink(href)}
    />
  );
}

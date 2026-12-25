import { ThreadUndoNotice } from "../features/home/ThreadUndoNotice";
import {
  useThreadUndoNotice,
  useThreadUndoNoticeListed,
} from "../features/home/thread-undo-notice";
import { useWorkspacePaneState } from "../features/layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";

/** Undo over an open conversation, above its composer. */
export function ConversationUndoNotice({ bottom }: { readonly bottom: number }) {
  const notice = useThreadUndoNotice();
  const listed = useThreadUndoNoticeListed();
  const { panes } = useWorkspacePaneState();
  const select = useSelectWorkspaceDetail();
  // The sidebar can also hold a page or a search without a thread list, and then Undo belongs here.
  if (!notice || (panes.primarySidebarVisible && listed)) return null;
  return (
    <ThreadUndoNotice
      visible
      bottom={bottom}
      onOpenThread={(params) => select({ name: "Thread", params })}
    />
  );
}

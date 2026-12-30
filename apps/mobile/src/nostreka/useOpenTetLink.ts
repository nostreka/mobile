import { StackActions, useNavigation } from "@react-navigation/native";
import { EnvironmentId, MessageId } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useGT } from "gt-react-native";
import { createContext, use, useSyncExternalStore } from "react";
import * as Dialog from "../components/ui/Dialog";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { useOpenThreadLink } from "../features/threads/useOpenThreadLink";
import { tryOpenWebLink } from "../lib/openExternalUrl";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import { resolveThreadLink } from "../state/entities";
import { useLinkedEnvironments } from "../state/peerLinks";
import { environmentPresentations } from "../state/presentation";
import { documentLink } from "./documentLink";
import { useOpenCitedSource } from "./useOpenCitedSource";
import { messageTaskLinks, taskUid } from "./messageTaskLinks";
import { openSpaceFiles } from "./spaceFiles";
import { isTetContactThreadIn, nostrekaTetClient as tet } from "./tetClient";
import { useOpenPassage } from "./TetHistory";

/** Closes the sheet a link sits in, since the page it opens comes up underneath. */
export const LeaveSheetContext = createContext<(() => void) | null>(null);

const homeEnvironment = () => {
  const { catalog, contactThreads } = tet.getSnapshot();
  const id = catalog?.homeEnvironmentId ?? contactThreads[0]?.environmentId;
  return id === undefined ? null : EnvironmentId.make(id);
};

/** Opens a link in Tet's text: threads and passages, documents of `spaceId`, and web addresses. */
export function useOpenTetLink(spaceId?: string, document?: string) {
  const gt = useGT();
  const navigation = useNavigation();
  const leaveSheet = use(LeaveSheetContext);
  const home = useSyncExternalStore(tet.subscribe, homeEnvironment);
  const linked = useLinkedEnvironments(home);
  const openThread = useOpenThreadLink(home);
  const openPassage = useOpenPassage();
  const openCitedSource = useOpenCitedSource(spaceId);

  const openThreadLink = (href: string) => {
    const [address = "", messageId] = href.split("#");
    const link = parseThreadLinkHref(address);
    if (!link) return false;
    const environmentId = link.environmentId ?? home;
    if (!environmentId) return false;
    const ref = resolveThreadLink((atom) => appAtomRegistry.get(atom), link, environmentId) ?? {
      environmentId,
      threadId: link.threadId,
    };
    const { contactThreads } = tet.getSnapshot();
    if (isTetContactThreadIn(contactThreads, ref.environmentId, ref.threadId)) {
      leaveSheet?.();
      openPassage({ source: "seszat", ...ref, ...(messageId ? { messageId } : {}) });
      return true;
    }
    const own = appAtomRegistry.get(environmentPresentations.presentationAtom(ref.environmentId));
    if (!own && !linked.has(ref.environmentId)) return false;
    if (messageId)
      requestThreadMessageJump(
        scopedThreadKey(ref.environmentId, ref.threadId),
        MessageId.make(messageId),
      );
    leaveSheet?.();
    openThread(ref);
    return true;
  };

  const openDocument = async (href: string) => {
    const target = documentLink(href, document);
    if (!target || !spaceId) return false;
    const { name } = target;
    const isProject = !!tet.getSnapshot().catalog?.spaces.find((space) => space.id === spaceId)
      ?.kataProject;
    if (isProject) {
      const documents = await tet
        .call<ReadonlyArray<{ name: string; revisionId: string }>>("projectDocuments", spaceId)
        .catch(() => []);
      const found = documents.find((entry) => entry.name === name);
      if (!found) return false;
      const { revisionId } = found;
      leaveSheet?.();
      navigation.dispatch(StackActions.push("TetDocument", { spaceId, ...target, revisionId }));
      return true;
    }
    const exists = await openSpaceFiles(spaceId)
      .then((files) => files.call<{ readonly kind: string }>("stat", { path: name }))
      .then((entry) => entry.kind === "file")
      .catch(() => false);
    if (!exists) return false;
    leaveSheet?.();
    navigation.dispatch(StackActions.push("TetDocument", { spaceId, ...target, revisionId: "" }));
    return true;
  };

  const openTask = async (href: string) => {
    const uid = taskUid(href);
    if (!uid) return false;
    const task = await messageTaskLinks.open(uid).catch(() => null);
    if (!task?.spaceId || !task.issue) {
      Dialog.alert(gt`Task unavailable`, gt`Check your connection and try again.`);
      return true;
    }
    leaveSheet?.();
    navigation.navigate("TetTask", { spaceId: task.spaceId, issue: task.issue });
    return true;
  };

  return async (href: string) => {
    if (
      openCitedSource(href) ||
      openThreadLink(href) ||
      (await openTask(href)) ||
      (await tryOpenWebLink(href)) ||
      (await openDocument(href))
    )
      return;
    Dialog.alert(gt`Could not open this link`, href);
  };
}

import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useMemo, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
import { ListActionRow } from "../components/ui/ListActionRow";
import { ListSection } from "../components/ui/ListSection";
import { Sheet } from "../components/ui/Sheet";
import { SheetScrollView } from "../components/ui/SheetScrollView";
import { appAtomRegistry } from "../state/atom-registry";
import { useLandscapeColors } from "./Landscape";
import { nostrekaTetClient as tet, type TetProjectMovePlan } from "./tetClient";
import { useThreadSpaces } from "./useReading";

type ProjectRequest =
  | {
      readonly kind: "assign";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly spaceId: string;
      readonly currentProjectId: string | null;
    }
  | {
      readonly kind: "create";
      readonly spaceId: string;
      readonly onCreated: (projectId: string) => void;
    }
  | {
      readonly kind: "move";
      readonly projectId: string;
      readonly projectName: string;
      readonly fromSpaceId: string;
    };

const projectRequestAtom = Atom.make<ProjectRequest | null>(null).pipe(Atom.keepAlive);

export function openThreadProject(request: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly spaceId: string;
  readonly currentProjectId: string | null;
}) {
  appAtomRegistry.set(projectRequestAtom, { kind: "assign", ...request });
}

export function openNewProject(spaceId: string, onCreated: (projectId: string) => void) {
  appAtomRegistry.set(projectRequestAtom, { kind: "create", spaceId, onCreated });
}

export function openMoveProject(request: {
  readonly projectId: string;
  readonly projectName: string;
  readonly fromSpaceId: string;
}) {
  appAtomRegistry.set(projectRequestAtom, { kind: "move", ...request });
}

export function ThreadProjectHost() {
  const request = useAtomValue(projectRequestAtom);
  if (!request) return null;
  const close = () => {
    if (appAtomRegistry.get(projectRequestAtom) === request)
      appAtomRegistry.set(projectRequestAtom, null);
  };
  return request.kind === "move" ? (
    <MoveProjectSheet key={JSON.stringify(request)} request={request} onClose={close} />
  ) : (
    <ThreadProjectSheet key={JSON.stringify(request)} request={request} onClose={close} />
  );
}

function MoveProjectSheet({
  request,
  onClose,
}: {
  readonly request: Extract<ProjectRequest, { readonly kind: "move" }>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { spaces, archivedSpaces } = useThreadSpaces();
  const targets = useMemo(
    () => [...spaces, ...archivedSpaces].filter((s) => s.id !== request.fromSpaceId),
    [spaces, archivedSpaces, request.fromSpaceId],
  );
  const [plans, setPlans] = useState<Readonly<Record<string, TetProjectMovePlan | "failed">>>({});
  const [busy, setBusy] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load reach previews for each target Space while sheet is open
  useEffect(() => {
    let active = true;
    for (const target of targets) {
      void tet
        .previewProjectMove(request.projectId, target.id)
        .then((plan) => {
          if (active) setPlans((prev) => ({ ...prev, [target.id]: plan }));
        })
        .catch(() => {
          if (active) setPlans((prev) => ({ ...prev, [target.id]: "failed" }));
        });
    }
    return () => {
      active = false;
    };
  }, [request.projectId, targets]);

  const move = async (targetId: string) => {
    const plan = plans[targetId];
    if (busy || !plan || plan === "failed") return;
    setBusy(true);
    try {
      await tet.moveProject(request.projectId, request.fromSpaceId, targetId, plan.preview);
      setBusy(false);
      onClose();
    } catch {
      setBusy(false);
      Dialog.alert(gt`Could not move project`, gt`Access may have changed. Try again.`);
    }
  };

  const summary = (plan: TetProjectMovePlan | "failed" | undefined) => {
    if (!plan) return gt`Checking access…`;
    if (plan === "failed") return gt`Could not check access`;
    const parts: string[] = [];
    if (plan.readers.length) parts.push(gt`New access: ${{ spaces: plan.readers.join(", ") }}`);
    else parts.push(gt`No one else gains access`);
    if (plan.detachedThreads > 0)
      parts.push(gt`Detached conversations: ${{ count: plan.detachedThreads }}`);
    if (plan.detachedFiles) parts.push(gt`Detached files: ${{ count: plan.detachedFiles }}`);
    return parts.join(" · ");
  };

  return (
    <Sheet title={gt`Move project`} onClose={onClose}>
      <SheetScrollView>
        <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            {gt`Move “${{ project: request.projectName }}” to another Space. Manually placed conversations stay where they are and detach from this project.`}
          </Text>
          <ListSection title={gt`Destination Space`}>
            {targets.map((target) => {
              const plan = plans[target.id];
              return (
                <ListActionRow
                  key={target.id}
                  label={target.name ?? target.id}
                  description={summary(plan)}
                  disabled={busy || !plan || plan === "failed"}
                  onPress={() => void move(target.id)}
                />
              );
            })}
          </ListSection>
        </View>
      </SheetScrollView>
    </Sheet>
  );
}

function ThreadProjectSheet({
  request,
  onClose,
}: {
  readonly request: Exclude<ProjectRequest, { readonly kind: "move" }>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { projectsOf, findSpace } = useThreadSpaces();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const space = findSpace(request.spaceId);
  const projects = projectsOf(request.spaceId).filter((p) => !p.archived);
  const title =
    request.kind === "create"
      ? gt({ context: "projects inside a Space" })`New project`
      : request.currentProjectId
        ? gt`Change project`
        : gt`Continue as a project`;

  const assign = async (projectId: string | null) => {
    if (request.kind !== "assign" || busy) return;
    setBusy(true);
    try {
      await tet.setThreadProject(
        { environmentId: request.environmentId, threadId: request.threadId },
        request.spaceId,
        projectId,
      );
      setBusy(false);
      onClose();
    } catch {
      setBusy(false);
      Dialog.alert(gt`Could not update project`, gt`Try again.`);
    }
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const created = await tet.createProject(request.spaceId, trimmed);
      if (request.kind === "assign") {
        await tet.setThreadProject(
          { environmentId: request.environmentId, threadId: request.threadId },
          request.spaceId,
          created.id,
        );
      }
      setBusy(false);
      onClose();
      if (request.kind === "create") request.onCreated(created.id);
    } catch {
      setBusy(false);
      Dialog.alert(gt`Could not create project`, gt`Try again.`);
    }
  };

  return (
    <Sheet title={title} onClose={onClose}>
      <SheetScrollView>
        <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            {request.kind === "create"
              ? gt`A project keeps conversations, files and decisions about one subject together in ${{ space: space?.name ?? request.spaceId }}.`
              : gt`Choose an existing project in this Space or create a new one. Your conversation stays here and no files are copied.`}
          </Text>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder={gt`New project name`}
              placeholderTextColor={colors.muted}
              editable={!busy}
              onSubmitEditing={() => void create()}
              style={{
                flex: 1,
                borderWidth: 1,
                borderColor: colors.rim,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                color: colors.text,
                fontSize: 15,
              }}
            />
            <Pressable
              disabled={busy || !name.trim()}
              onPress={() => void create()}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 10,
                backgroundColor: colors.accent,
                opacity: busy || !name.trim() ? 0.5 : 1,
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "600", fontSize: 14 }}>{gt`Create`}</Text>
            </Pressable>
          </View>
          {request.kind === "assign" && projects.length > 0 ? (
            <ListSection title={gt`Existing projects`}>
              {projects.map((project) => (
                <ListActionRow
                  key={project.id}
                  label={project.name ?? project.id}
                  description={project.id === request.currentProjectId ? gt`Current` : undefined}
                  disabled={busy || project.id === request.currentProjectId}
                  onPress={() => void assign(project.id)}
                />
              ))}
            </ListSection>
          ) : null}
          {request.kind === "assign" && request.currentProjectId ? (
            <ListSection>
              <ListActionRow
                label={gt`Remove from project`}
                disabled={busy}
                onPress={() => void assign(null)}
              />
            </ListSection>
          ) : null}
        </View>
      </SheetScrollView>
    </Sheet>
  );
}

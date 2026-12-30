import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
import { ListActionRow } from "../components/ui/ListActionRow";
import { ListSection } from "../components/ui/ListSection";
import { Sheet } from "../components/ui/Sheet";
import { SheetScrollView } from "../components/ui/SheetScrollView";
import { appAtomRegistry } from "../state/atom-registry";
import { useLandscapeColors } from "./Landscape";
import { nostrekaTetClient as tet } from "./tetClient";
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

export function openNewProject(spaceId: string) {
  appAtomRegistry.set(projectRequestAtom, { kind: "create", spaceId });
}

export function ThreadProjectHost() {
  const request = useAtomValue(projectRequestAtom);
  return request ? (
    <ThreadProjectSheet
      key={JSON.stringify(request)}
      request={request}
      onClose={() => {
        if (appAtomRegistry.get(projectRequestAtom) === request)
          appAtomRegistry.set(projectRequestAtom, null);
      }}
    />
  ) : null;
}

function ThreadProjectSheet({
  request,
  onClose,
}: {
  readonly request: ProjectRequest;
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
      ? gt`New project`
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

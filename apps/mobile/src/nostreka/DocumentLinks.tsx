import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useCallback } from "react";
import { View } from "react-native";
import {
  fileName,
  hasLinks,
  linkedStage,
  type DocumentLinks,
  type LinkedSource,
  type LinkedTask,
} from "./documentLinks";
import { Muted } from "./SpaceLists";
import { STAGES } from "./TaskState";
import { nostrekaTetClient as tet } from "./tetClient";
import { Heading, Row, useTetRead } from "./TetPage";

/** Where a task or a document comes from. */
export function SourceLink({ source }: { source: LinkedSource }) {
  const gt = useGT();
  const navigation = useNavigation();
  if (source.unavailable)
    return (
      <View>
        <Heading>{gt`Comes from`}</Heading>
        <Muted>{gt`The source isn’t available here.`}</Muted>
      </View>
    );
  const { spaceId, itemId, name, space, revisionId, isCurrent } = source;
  const open = (version: string) =>
    navigation.dispatch(
      StackActions.push("TetDocument", { spaceId, itemId, name, revisionId: version }),
    );
  return (
    <View>
      <Heading>{gt`Comes from`}</Heading>
      <Row title={fileName(name)} subtitle={space} onPress={() => open("")} />
      {isCurrent === false && revisionId ? (
        <Row title={gt`Version used then`} onPress={() => open(revisionId)} />
      ) : null}
    </View>
  );
}

function TaskLinks({ tasks }: { tasks: readonly LinkedTask[] }) {
  const m = useMessages();
  const navigation = useNavigation();
  return tasks.map((task) => {
    const stage = linkedStage(task, STAGES);
    return (
      <Row
        key={task.uid}
        title={task.title}
        subtitle={[stage && m(STAGES[stage].label), `${task.projectName}#${task.ref}`]
          .filter(Boolean)
          .join(" · ")}
        onPress={() =>
          navigation.dispatch(
            StackActions.push("TetTask", { spaceId: task.project, issue: task.ref }),
          )
        }
      />
    );
  });
}

/** What a document comes from and what came from it. An older home knows neither, and then nothing shows. */
export function DocumentLinksView({
  spaceId,
  name,
  itemId,
}: {
  spaceId: string;
  name: string;
  itemId?: string | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const read = useCallback(
    (signal: AbortSignal) =>
      tet.call<DocumentLinks>("documentLinks", spaceId, itemId ? { itemId } : { name }, signal),
    [spaceId, name, itemId],
  );
  const { last: links } = useTetRead(read, true);
  if (!links || !hasLinks(links)) return null;
  const { source, documents, tasks, hidden, partial } = links;
  return (
    <>
      {source ? <SourceLink source={source} /> : null}
      {documents.length + tasks.length > 0 || hidden || partial ? (
        <View>
          <Heading>{gt`What came from it`}</Heading>
          <TaskLinks tasks={tasks} />
          {documents.map((document) => (
            <View key={`${document.spaceId}/${document.itemId}`}>
              <Row
                title={fileName(document.name)}
                subtitle={document.space}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.push("TetDocument", {
                      spaceId: document.spaceId,
                      itemId: document.itemId,
                      name: document.name,
                      revisionId: "",
                    }),
                  )
                }
              />
              {document.tasks.length ? (
                <View style={{ paddingLeft: 16 }}>
                  <TaskLinks tasks={document.tasks} />
                </View>
              ) : null}
            </View>
          ))}
          {hidden ? <Muted>{gt`Some linked work isn’t available from this Space.`}</Muted> : null}
          {partial ? <Muted>{gt`Couldn’t read all linked tasks.`}</Muted> : null}
        </View>
      ) : null}
    </>
  );
}

import { RequestHeading } from "./RequestHeading";
import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@t3tools/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { T, useGT, useMessages, plural, part } from "gt-react-native";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { ControlPill } from "../../components/ui/ControlPill";

import { cn } from "../../lib/cn";
import { needOf, pageNeedLabel } from "../../nostreka/pageNeed";
import { askedInThread, lostItsPage } from "../../nostreka/pageRequest";
import { TakeOverPage, useReturnedPage } from "../../nostreka/TakeOverPage";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { appAtomRegistry } from "../../state/atom-registry";
import { useLiveThreadLinkLabels } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import {
  isPendingUserInputOptionSelected,
  buildPendingUserInputAnswers,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { QuestionDraft } from "../../state/use-selected-thread-requests";
import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly offline?: boolean;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, QuestionDraft>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => ReadonlyArray<string> | undefined;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
}

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(
      props.workspaceRoot,
      link.path,
      appAtomRegistry.get(serverEnvironment.configValueAtom(props.environmentId))?.homeDirectory,
    );
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={styles.nativeTextStyle}
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const m = useMessages();
  const { colorScheme } = useControlTheme();
  const count = props.pendingUserInput.questions.length;
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === props.pendingUserInput.requestId;
  const responseDisabled = !canRespond || isResponding;
  const submitDisabled = responseDisabled || !props.canOperateThread;
  const [index, setIndex] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const question = props.pendingUserInput.questions[index];
  const draft = question && props.drafts[question.id];
  const { page, requestId, questions } = props.pendingUserInput;
  // Handing the page back answers the question. Only an old Browser leaves that to the person.
  const confirms = useReturnedPage(askedInThread(requestId)) === "confirm";
  const offersOptions = page ? confirms : !lostItsPage({ id: requestId, questions });
  const displaced = draft?.displaced;
  const last = index === count - 1;
  const canAdvance = last
    ? props.answers !== null
    : question && buildPendingUserInputAnswers([question], props.drafts) !== null;
  const advance = () => {
    if (submitDisabled || props.collapsed || confirm || !canAdvance) return;
    if (last) void props.onSubmit();
    else setIndex(index + 1);
  };
  const [chosen, setChosen] = useState<ReadonlyArray<string>>();
  const cancelAdvance = () => setChosen(undefined);
  const hasAttachments = Object.values(props.drafts).some(
    (field) => field.attachmentCount || field.attachmentsBlocked,
  );
  // The draft store can render after the tap, so compare the two only when the timer fires.
  const autoAdvance = useEffectEvent((selection: ReadonlyArray<string>) => {
    if (draft?.selectedOptionValues === selection && !hasAttachments) advance();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each tap restarts the timer, and unmounting stops it
  useLayoutEffect(() => {
    if (!chosen) return;
    const timer = setTimeout(() => {
      setChosen(undefined);
      autoAdvance(chosen);
    }, 200);
    return () => clearTimeout(timer);
  }, [chosen]);
  const choose = (value: string) => {
    if (!question) return;
    const selection = props.onSelectOption(props.pendingUserInput.requestId, question, value);
    if (!submitDisabled && !question.multiSelect && !hasAttachments) setChosen(selection);
  };
  const setDirection = markdownProseDirection(
    props.pendingUserInput.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );

  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const notifyCoverage = () => {
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  // Android hit-tests inside the parent; its height is also the space the card takes below the feed.
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center justify-center gap-2"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${plural(
          { count },
          {
            one: part`Expand user input, ${{ count }} question`,
            other: part`Expand user input, ${{ count }} questions`,
          },
        )}`}
        onPress={props.onToggleCollapsed}
        className="min-h-[44px] shrink justify-center active:opacity-70"
      >
        <Chip
          glass
          colorScheme={colorScheme}
          label={gt`${plural({ count }, { one: part`${{ count }} question`, other: part`${{ count }} questions` })}`}
          trailingIcon="chevron.up"
        />
      </Pressable>
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-warning-border bg-card-alt p-4"
      style={cardAnimatedStyle}
    >
      <View className="flex-row items-center gap-2">
        {index > 0 && !confirm ? (
          <ControlPill
            accessibilityLabel={gt`Back`}
            icon="chevron.left"
            disabled={isResponding}
            onPress={() => {
              cancelAdvance();
              setIndex(index - 1);
            }}
          />
        ) : null}
        <View className="min-w-0 flex-1">
          <RequestHeading
            icon={page ? "globe" : "questionmark.bubble"}
            title={page ? pageNeedLabel(needOf(page), m) : question?.header.trim() || gt`Question`}
          />
        </View>
        {count > 1 ? (
          <Text className="text-sm tabular-nums text-warning-foreground">
            {index + 1}/{count}
          </Text>
        ) : null}
        <ControlPill
          accessibilityLabel={gt`Collapse user input`}
          icon="chevron.down"
          onPress={() => {
            cancelAdvance();
            setConfirm(false);
            props.onToggleCollapsed();
          }}
        />
        {props.onStopThread ? (
          <ControlPill
            accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
            icon="stop.fill"
            variant="danger"
            disabled={!props.canOperateThread}
            onPress={() => {
              cancelAdvance();
              props.onStopThread?.();
            }}
          />
        ) : null}
      </View>
      {confirm ? (
        <>
          <Text className="font-t3-bold text-base text-foreground">
            {count > 1 ? gt`Dismiss all questions?` : gt`Dismiss without answering?`}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={gt`Back`}
              tone="primary"
              disabled={isResponding}
              onPress={() => setConfirm(false)}
            />
            <Button
              label={gt({ context: "dismiss a question" })`Dismiss`}
              tone="outline"
              disabled={isResponding}
              onPress={() => void props.onDismiss()}
            />
          </View>
        </>
      ) : (
        <>
          <ScrollView
            key={question?.id}
            bounces={false}
            className="min-h-0"
            contentContainerClassName="gap-2.5 pb-1"
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator
            style={{ flexShrink: 1 }}
          >
            {!canRespond ? (
              <Text className="font-sans text-sm leading-5 text-foreground-muted">
                <T>
                  The provider process for this request is no longer available. Interrupt or restart
                  the run to continue.
                </T>
              </Text>
            ) : null}
            {question ? (
              <View className="gap-2 pt-1">
                <QuestionText
                  markdown={question.question}
                  environmentId={props.environmentId}
                  threadId={props.threadId}
                  workspaceRoot={props.workspaceRoot}
                  setDirection={setDirection}
                  preserveSoftBreaks
                />
                {question.multiSelect ? (
                  <Text textRole="footnote" className="text-foreground-secondary">
                    <T>Select all that apply</T>
                  </Text>
                ) : null}
                {page ? (
                  <>
                    <Text textRole="footnote" className="text-foreground-secondary">
                      {page.origin}
                    </Text>
                    <TakeOverPage
                      environmentId={props.environmentId}
                      threadId={props.threadId}
                      page={page}
                      instruction={question.question}
                      request={askedInThread(requestId)}
                      disabled={!canRespond || (!props.canOperateThread && !props.offline)}
                    />
                  </>
                ) : null}
                {question.options.length && offersOptions ? (
                  <View className="overflow-hidden rounded-[17px] border border-border bg-card">
                    {question.options.map((option, index) => {
                      const optionValue = option.value ?? option.label.trim();
                      const selected = isPendingUserInputOptionSelected(
                        question,
                        draft,
                        optionValue,
                      );
                      const description =
                        option.description !== option.label ? option.description : undefined;
                      return (
                        <View
                          key={optionValue}
                          className={index > 0 ? "border-t border-border-subtle" : undefined}
                        >
                          <Pressable
                            accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                            accessibilityState={{ checked: selected, disabled: responseDisabled }}
                            disabled={responseDisabled}
                            className={cn(
                              "min-h-11 flex-row items-center gap-2 px-3 py-[11px] active:bg-subtle",
                              selected && "bg-subtle",
                              responseDisabled && "opacity-45",
                            )}
                            onPress={() => choose(optionValue)}
                          >
                            <View
                              accessibilityElementsHidden
                              importantForAccessibility="no-hide-descendants"
                              className={cn(
                                "size-5 items-center justify-center border",
                                question.multiSelect ? "rounded-md" : "rounded-full",
                                selected ? "border-primary bg-primary" : "border-foreground-muted",
                              )}
                            >
                              {!selected ? null : question.multiSelect ? (
                                <SymbolView
                                  name="checkmark"
                                  size={14}
                                  tintColorClassName="accent-primary-foreground"
                                />
                              ) : (
                                <View className="size-2 rounded-full bg-primary-foreground" />
                              )}
                            </View>
                            <View className="min-w-0 flex-1 gap-0.5">
                              <Text
                                textRole="footnote"
                                className={selected ? "text-primary-text" : "text-foreground"}
                                style={proseDirectionStyle(option.label, setDirection)}
                              >
                                {option.label}
                              </Text>
                              {description ? (
                                <Text
                                  textRole="footnote"
                                  className="text-foreground-secondary"
                                  style={proseDirectionStyle(description, setDirection)}
                                >
                                  {description}
                                </Text>
                              ) : null}
                            </View>
                          </Pressable>
                          {option.preview ? (
                            <View className="px-4 pb-3">
                              <QuestionText
                                markdown={option.preview}
                                environmentId={props.environmentId}
                                threadId={props.threadId}
                                workspaceRoot={props.workspaceRoot}
                                setDirection={setDirection}
                                preserveSoftBreaks
                              />
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : null}
                {question.allowCustomAnswer !== false ? (
                  <QuestionAttachments
                    key={question.id}
                    requestId={props.pendingUserInput.requestId}
                    question={question}
                    questions={props.pendingUserInput.questions}
                    disabled={responseDisabled}
                    value={draft?.customAnswer ?? ""}
                    placeholder={
                      page ? gt`Or answer in words, for example why it can’t be done…` : undefined
                    }
                    onChangeText={(value) =>
                      props.onChangeCustomAnswer(
                        props.pendingUserInput.requestId,
                        question.id,
                        value,
                      )
                    }
                    onInputFocusChange={props.onInputFocusChange}
                  />
                ) : null}
                {displaced ? (
                  <Button
                    label={gt`Restore draft`}
                    tone="outline"
                    disabled={responseDisabled}
                    onPress={() => {
                      cancelAdvance();
                      props.onChangeCustomAnswer(
                        props.pendingUserInput.requestId,
                        question.id,
                        displaced,
                      );
                    }}
                  />
                ) : null}
              </View>
            ) : null}
          </ScrollView>
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={last ? gt`Send answer` : gt`Next`}
              tone={page ? "outline" : "primary"}
              disabled={submitDisabled || !canAdvance}
              onPress={() => {
                cancelAdvance();
                advance();
              }}
            />
            {props.pendingUserInput.dismissible ? (
              <Button
                label={gt`Dismiss question`}
                tone="outline"
                disabled={isResponding}
                onPress={() => {
                  cancelAdvance();
                  setConfirm(true);
                }}
              />
            ) : null}
          </View>
        </>
      )}
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          {props.offline ? (
            <T>The computer is offline. You can reply when it reconnects.</T>
          ) : (
            <T>This connection cannot submit answers.</T>
          )}
        </Text>
      ) : null}
    </Animated.View>
  );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}

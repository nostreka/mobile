import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ProjectId,
  RuntimeMode,
  ServerConfig,
  TaskComplexity,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { resolveNewThreadRuntimeMode } from "../features/threads/thread-settings-options";
import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  resolveSelectableModelSelection,
} from "../lib/modelOptions";
import { candidateSelection, previewTier, routingPreview } from "../state/model-routing";
import { mobilePreferencesAtom } from "../state/preferences";
import { useEnvironmentQuery } from "../state/query";
import { useComposerDraftSettings } from "../state/use-composer-drafts";

export function useModelRouting(
  config: ServerConfig | null,
  environmentId: EnvironmentId | null,
  mode: RuntimeMode | undefined,
  projectId: ProjectId | null,
  preferred?: TaskComplexity,
) {
  const enabled = config?.environment.capabilities.threadModelRouting;
  const query = useEnvironmentQuery(
    enabled && environmentId && mode ? routingPreview(environmentId, mode, projectId) : null,
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const remembered = AsyncResult.isSuccess(preferences) ? preferences.value.autoTier : undefined;
  return {
    preview: query.data,
    tier: previewTier(query.data, preferred ?? remembered),
    pending: enabled && !query.error && (!query.data || AsyncResult.isInitial(preferences)),
  };
}

export function useDraftModel(
  draftKey: string,
  config: ServerConfig | null,
  environmentId: EnvironmentId | null,
) {
  const gt = useGT();
  const { modelSelection, runtimeMode, routedComplexity } = useComposerDraftSettings(draftKey);
  const mode = config
    ? resolveNewThreadRuntimeMode(
        runtimeMode,
        config.settings.defaultRuntimeMode,
        config.managedPolicy,
      )
    : undefined;
  const routing = useModelRouting(config, environmentId, mode, null, routedComplexity);
  const selection = resolveSelectableModelSelection(config, modelSelection ?? null, null);
  const preferred = resolveDefaultableModelSelection(
    config,
    config?.settings.defaultModelSelection ?? null,
    null,
  );
  const fallback = resolveNewTaskModelSelection({
    draftSelection: routedComplexity ? null : selection,
    projectDefaultSelection: preferred,
    stickySelection: null,
    modelOptions: buildModelOptions(config, selection ?? preferred, undefined, null),
  });
  const auto = !selection || routedComplexity ? routing.tier : undefined;
  const pin = auto && routedComplexity === auto.complexity ? modelSelection : undefined;
  const winner = auto?.winner;
  const model = pin ?? (winner?.available ? candidateSelection(winner) : fallback);
  const blocked =
    routing.pending && (!selection || routedComplexity)
      ? gt`Choosing a model…`
      : auto && !pin && !winner?.available
        ? gt`No model available`
        : null;
  return { ...routing, model, mode, blocked, autoTier: auto?.complexity };
}

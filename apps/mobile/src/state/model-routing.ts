import type {
  EnvironmentId,
  ProjectId,
  RuntimeMode,
  ModelRoutingPreviewCandidate,
  ModelSelection,
  TaskComplexity,
  ModelRoutingPreviewResult,
} from "@t3tools/contracts";
import { serverEnvironment } from "./server";

export const conversationTiers = ["standard", "complex", "all_in"] as const;

export function routingPreview(
  environmentId: EnvironmentId,
  runtimeMode: RuntimeMode,
  projectId: ProjectId | null,
) {
  return serverEnvironment.modelRoutingPreview({
    environmentId,
    input: { projectId, runtimeMode, locationContext: false, tiers: conversationTiers },
  });
}

export function previewTier(
  preview: ModelRoutingPreviewResult | null,
  preferred: TaskComplexity = "standard",
) {
  const enabled = (tier: TaskComplexity) =>
    preview?.tiers.find((row) => row.complexity === tier && row.enabled);
  return enabled(preferred) ?? conversationTiers.map(enabled).find(Boolean);
}

export function candidateSelection({
  instanceId,
  model,
  options,
}: ModelRoutingPreviewCandidate): ModelSelection {
  return { instanceId, model, options };
}

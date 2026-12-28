// Preview selection adapted from nostreka/nostreka@b6008a6d90d9b2afb1a909996e5d10c0c2001fcc (client/view/guidance-data.js).

export const GUIDANCE_FORMAT = 2;

export type RoleMode = "always" | "skill" | false;
export type Roles = "tet" | "work" | "all" | Partial<Record<"tet" | "work", RoleMode>>;
export type SourceKind = "bundled" | "managed" | "repo" | "native" | "unknown";

export interface GuidanceEntry {
  purpose?: string;
  instructions?: string;
  files?: Record<string, string> | undefined;
  forRoles?: Roles;
}

export interface ManagedStatus {
  state: "unconfigured" | "accepted" | "withdrawn" | "rejected";
  enabled: boolean;
  acceptedDigest: string | null;
  revision: number;
  entryCount: number;
  lastSuccessAt: string | null;
  errorCode: string | null;
}

export interface ShadowedLayer {
  source: string;
  sourceKind: SourceKind;
  sourceId?: string;
  repoUrl?: string;
  sourceHostName?: string;
  revision?: number;
}

export interface GuidanceWhy {
  sourceKind: SourceKind;
  source: string;
  sourceId?: string;
  managedDigest?: string;
  repoUrl?: string;
  branch?: string;
  subpath?: string;
  commitSha?: string;
  repoScope?: "local" | "sync";
  sourceHostName?: string;
  role: "tet" | "work";
  deliveryMode: "always" | "skill" | null;
  invocation?: "auto" | "explicit";
  hosts?: string[] | null;
  matchedHost?: string | null;
  matchedHostName?: string | null;
  harnesses?: string[] | null;
  matchedHarness?: string | null;
  overridesBundled?: boolean;
  overridesManaged?: boolean;
  hidesNewerManaged?: boolean;
  managedDetached?: boolean;
  repoCollision?: boolean;
  shadowed?: ShadowedLayer[];
}

export interface GuidanceRow extends GuidanceEntry {
  id: string;
  revision: number;
  kind: "instruction" | "skill";
  name: string;
  enabled: boolean;
  source: string;
  sourceKind: SourceKind;
  sourceId?: string | null;
  managedDigest?: string;
  repoUrl?: string;
  branch?: string;
  subpath?: string;
  commitSha?: string;
  repoScope?: "local" | "sync";
  sourceHostName?: string;
  overridesBundled?: boolean;
  overridesManaged?: boolean;
  overridesRepo?: boolean;
  hidesNewerManaged?: boolean;
  managedDetached?: boolean;
  managedDisabled?: boolean;
  underneathSourceKind?: SourceKind | null;
  managedVersion?: GuidanceEntry & { revision?: number };
  invocation?: "auto" | "explicit";
  why?: GuidanceWhy;
}

export interface GuidanceLastChange {
  kind: "instruction" | "skill" | "source";
  name: string;
  action: "save" | "remove" | "enable" | "disable";
  revision: number;
  targetLayer?: "bundled" | "managed" | "managedSource";
  before?: GuidanceEntry;
  after?: GuidanceEntry;
}

export interface GuidanceSnapshot {
  entries: GuidanceRow[];
  revision: number;
  preview: string;
  tetWhy?: Record<string, GuidanceWhy>;
  workPreview?: {
    rules: string;
    skills: { name: string; purpose: string; invocation?: "explicit" }[];
    activeIds: string[];
    entries: GuidanceRow[];
    why?: Record<string, GuidanceWhy>;
  };
  managed?: ManagedStatus;
  hostEnvironmentId?: string;
  hostName?: string;
  lastChange?: GuidanceLastChange | null;
}

export interface GuidanceWorkContext {
  environmentId: string;
  threadId: string;
  driver?: string | undefined;
  host?: string | undefined;
}

interface NamedEntry {
  kind: "instruction" | "skill";
  name: string;
  before?: GuidanceEntry;
}

export interface GuidanceChange extends NamedEntry {
  status: "saved" | "removed" | "enabled" | "disabled";
  revision: number;
  undoRevision?: number;
  after?: GuidanceEntry;
  overridesManaged?: boolean;
  restoredManaged?: boolean;
}

export interface Proposal extends NamedEntry, GuidanceEntry {
  id: string;
  threadId: string;
  action: "save" | "remove" | "enable" | "disable";
}

export interface ContactMemory {
  revision: number;
  change?: (NamedEntry & { revision: number; targetLayer?: string }) | null;
  writes?: (GuidanceChange & { messageId: string })[];
  proposals?: Proposal[];
  managed?: ManagedStatus;
  hostName?: string;
}

export function canUndo(data: ContactMemory | undefined, row: GuidanceChange) {
  return (
    row.undoRevision !== undefined &&
    data?.revision === row.undoRevision &&
    data.change?.revision === row.undoRevision &&
    data.change.kind === row.kind &&
    data.change.name === row.name
  );
}

export function shortDigest(digest: string | null | undefined): string {
  if (!digest) return "";
  return digest.replace(/^sha256:/, "").slice(0, 8);
}

export function audienceOf(roles?: Roles): "tet" | "work" | "all" {
  if (!roles || typeof roles === "string") return roles ?? "all";
  return roles.tet && roles.work ? "all" : roles.tet ? "tet" : "work";
}

function deliveryMode(row: Pick<GuidanceRow, "kind" | "why">): "always" | "skill" {
  return row.why?.deliveryMode ?? (row.kind === "skill" ? "skill" : "always");
}

export interface PreviewRow {
  name: string;
  purpose?: string;
  instructions?: string;
  files?: Record<string, string>;
  why?: GuidanceWhy;
}

/** Ported from nostreka/nostreka client/view/guidance-data.js (`previewEntries`). */
export function previewEntries(data: GuidanceSnapshot, tet: boolean): PreviewRow[] {
  if (!tet) {
    const active = data.workPreview?.entries ?? [];
    return active.map((row) => {
      const why = data.workPreview?.why?.[row.id] ?? row.why;
      const mode =
        why?.deliveryMode ??
        (typeof row.forRoles === "object" ? row.forRoles?.work : undefined) ??
        deliveryMode(row);
      return mode === "skill"
        ? { name: row.name, purpose: row.purpose || row.name, ...(why ? { why } : {}) }
        : {
            name: row.name,
            ...(row.purpose ? { purpose: row.purpose } : {}),
            ...(row.instructions ? { instructions: row.instructions } : {}),
            ...(row.files ? { files: row.files } : {}),
            ...(why ? { why } : {}),
          };
    });
  }
  const active = data.entries.filter(
    (entry) =>
      entry.enabled &&
      (entry.forRoles === "all" ||
        entry.forRoles === "tet" ||
        (typeof entry.forRoles === "object" && Boolean(entry.forRoles?.tet))),
  );
  const parsed = JSON.parse(data.preview || '{"instructions":[],"skills":[]}') as {
    instructions?: { name: string; instructions: string }[];
    skills?: { name: string; purpose: string }[];
  };
  const explanations = new Map<string, GuidanceWhy>();
  for (const entry of active) {
    const why = entry.why ?? data.tetWhy?.[entry.id];
    if (why?.deliveryMode) explanations.set(`${why.deliveryMode}:${entry.name}`, why);
  }
  const explain = (
    row: { name: string; instructions?: string; purpose?: string },
    mode: "always" | "skill",
  ): PreviewRow => {
    const why = explanations.get(`${mode}:${row.name}`);
    if (!why && mode === "skill") {
      return {
        ...row,
        why: { role: "tet", sourceKind: "bundled", source: "bundled", deliveryMode: mode },
      };
    }
    return why ? { ...row, why } : row;
  };
  return [
    ...(parsed.instructions ?? []).map((row) => explain(row, "always")),
    ...(parsed.skills ?? []).map((row) => explain(row, "skill")),
  ];
}

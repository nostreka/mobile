export type Roles = "tet" | "work" | "all" | Partial<Record<"tet" | "work", "always" | "skill">>;
export interface GuidanceEntry {
  purpose?: string;
  instructions?: string;
  files?: Record<string, string> | undefined;
  forRoles?: Roles;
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
}
export interface Proposal extends NamedEntry, GuidanceEntry {
  id: string;
  threadId: string;
  action: "save" | "remove" | "enable" | "disable";
}
export interface ContactMemory {
  revision: number;
  change?: (NamedEntry & { revision: number }) | null;
  writes?: (GuidanceChange & { messageId: string })[];
  proposals?: Proposal[];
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

import { describe, expect, it } from "vite-plus/test";

import {
  T3_MCP_TOOL_NAMES,
  isT3McpServerName,
  resolveT3McpSummaryAction,
  resolveT3McpToolId,
  resolveT3McpToolPresentation,
} from "./t3McpToolPresentation.ts";

describe("resolveT3McpToolPresentation", () => {
  it("recognizes every T3 tool across provider prefixes and completion suffixes", () => {
    for (const tool of T3_MCP_TOOL_NAMES) {
      const presentation = resolveT3McpToolPresentation(tool);
      for (const prefix of [
        "mcp__t3-code__",
        "mcp__t3_code__",
        "mcp__t3code__",
        "T3-code.",
        "t3code.",
        "t3-code-direct.",
        "mcp__t3_code_direct__",
        "t3_code/",
        "t3code:",
        "mcp_t3-code_",
        "T3 Code ",
        "t3-code · ",
      ]) {
        expect(resolveT3McpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveT3McpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveT3McpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveT3McpSummaryAction("mcp__t3-code__t3_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveT3McpSummaryAction("t3_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveT3McpSummaryAction("t3_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveT3McpSummaryAction("t3_thread_configure", {})).toBe("thread-configuration");
    expect(resolveT3McpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveT3McpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });

  it("resolves seszat server prefixes and seszat_-prefixed tools alongside t3-code names", () => {
    expect(isT3McpServerName("seszat")).toBe(true);
    expect(isT3McpServerName("seszat-direct")).toBe(true);
    expect(isT3McpServerName("t3-code")).toBe(true);

    expect(resolveT3McpToolId("mcp__seszat__html_render")).toBe("html_render");
    expect(resolveT3McpToolId("seszat.html_render")).toBe("html_render");
    expect(resolveT3McpToolId("mcp__seszat__send_to_user")).toBe("send_to_user");
    expect(resolveT3McpToolId("mcp__seszat__delegate_task")).toBe("delegate_task");
    expect(resolveT3McpToolId("mcp__seszat-direct__seszat_thread_wait")).toBe("t3_thread_wait");
    expect(resolveT3McpToolId("seszat-direct.seszat_attachment_publish")).toBe(
      "t3_attachment_publish",
    );
    expect(resolveT3McpToolId("seszat-abc_seszat_thread_wait")).toBe("t3_thread_wait");
    expect(resolveT3McpToolId("mcp__t3-code__t3_thread_wait")).toBe("t3_thread_wait");

    expect(resolveT3McpToolPresentation("mcp__seszat__html_render")).toEqual(
      resolveT3McpToolPresentation("html_render"),
    );
    expect(resolveT3McpSummaryAction("mcp__seszat__seszat_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveT3McpSummaryAction("mcp__seszat__seszat_thread_configure", {})).toBe(
      "thread-configuration",
    );
  });
});

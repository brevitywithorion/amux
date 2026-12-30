import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan } from "../src/projects/reconcile.js";

const mocks = vi.hoisted(() => ({
  syncProjects: vi.fn(),
  loadRegistry: vi.fn(() => ({ initialized: true })),
}));

vi.mock("../src/projects/sync.js", () => ({
  syncProjects: mocks.syncProjects,
  loadRegistry: mocks.loadRegistry,
  REGISTRY_FILE: "/unused/registry.json",
}));
vi.mock("../src/harness/registry.js", () => ({ getHarnesses: () => [] }));

describe("projects list preview", () => {
  const originalArgv = process.argv;
  let logs: string[];

  beforeEach(() => {
    vi.resetModules();
    mocks.syncProjects.mockReset();
    logs = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(""));
    });
  });

  afterEach(() => {
    process.argv = originalArgv;
    vi.restoreAllMocks();
  });

  async function preview(plan: Plan): Promise<string> {
    mocks.syncProjects.mockResolvedValue({ plan });
    process.argv = [originalArgv[0], "amux", "projects", "list"];
    await import("../src/cli.js");
    await vi.waitFor(() => {
      expect(logs.length).toBeGreaterThan(1);
    });
    expect(mocks.syncProjects).toHaveBeenCalledExactlyOnceWith({ apply: false });
    return logs.join("\n");
  }

  const emptyPlan = (): Plan => ({
    registry: [], actions: [], heldDeletes: [], removed: [], skipped: [],
  });
  const skipped = [
    { key: "missing", name: "缺失的项目", reason: "目录不存在" },
    { key: "other", name: "Other project", reason: "unavailable" },
  ];

  it("reports the normal aligned state when there are no actions or skipped projects", async () => {
    const output = await preview(emptyPlan());
    expect(output).toContain("两端项目已完全对齐，无需操作。");
    expect(output).not.toContain("跳过");
  });

  it.each([1, 2])("does not claim full alignment when %i projects were skipped", async (count) => {
    const output = await preview({ ...emptyPlan(), skipped: skipped.slice(0, count) });
    expect(output).not.toContain("两端项目已完全对齐");
    expect(output).toContain("无需执行变更，但有部分项目被跳过");
    for (const item of skipped.slice(0, count)) {
      expect(output).toContain(item.name);
      expect(output).toContain(item.reason);
    }
  });

  it.each([false, true])("preserves pending action details (skipped: %s)", async (hasSkipped) => {
    const output = await preview({
      ...emptyPlan(),
      skipped: hasSkipped ? skipped : [],
      actions: [{ type: "create", harness: "codex", key: "p", name: "Pending project", roots: ["/tmp/project"], peers: {} }],
    });
    expect(output).toContain("待执行变更（1）");
    expect(output).toContain("Pending project");
    expect(output).toContain("amux projects sync --yes");
    expect(output).not.toContain("两端项目已完全对齐");
    expect(output).not.toContain("无需执行变更，但有部分项目被跳过");
  });
});

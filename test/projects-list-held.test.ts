import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, Plan } from "../src/projects/reconcile.js";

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

describe("projects list preview with held changes", () => {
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
  const held: Action[] = [
    { type: "delete", harness: "codex", key: "a", id: "1", name: "旧项目", reason: "目录已删除" },
    { type: "delete", harness: "antigravity", key: "b", id: "2", name: "Old project", reason: "removed" },
  ];
  const pending: Action = {
    type: "create", harness: "codex", key: "p", name: "Pending project", roots: ["/tmp/project"], peers: {},
  };
  const aligned = "两端项目已完全对齐，无需操作。";

  it("reports the aligned state when there are no actions or held changes", async () => {
    const output = await preview(emptyPlan());
    expect(output).toContain(aligned);
    expect(output).not.toContain("已暂停的删除");
  });

  it("lists held changes and does not claim alignment when only held changes exist", async () => {
    const output = await preview({ ...emptyPlan(), heldDeletes: held });
    expect(output).not.toContain(aligned);
    expect(output).toContain("已暂停的删除（2）");
    expect(output).toContain("不会自动应用");
    expect(output).toContain("旧项目");
    expect(output).toContain("Old project");
    expect(output).toContain("amux projects sync --yes --force-delete");
    expect(output).not.toContain("待执行变更");
  });

  it("keeps the normal action presentation when there are no held changes", async () => {
    const output = await preview({ ...emptyPlan(), actions: [pending] });
    expect(output).toContain("待执行变更（1）");
    expect(output).toContain("Pending project");
    expect(output).toContain("amux projects sync --yes");
    expect(output).not.toContain("已暂停的删除");
    expect(output).not.toContain(aligned);
  });

  it("shows both pending actions and held changes in a mixed plan", async () => {
    const output = await preview({
      ...emptyPlan(),
      actions: [pending],
      heldDeletes: held.slice(0, 1),
      skipped: [{ key: "s", name: "Skipped project", reason: "unavailable" }],
    });
    expect(output).toContain("待执行变更（1）");
    expect(output).toContain("已暂停的删除（1）");
    expect(output).toContain("旧项目");
    expect(output).not.toContain("Old project");
    expect(output).toContain("Skipped project");
    expect(output).not.toContain(aligned);
    expect(output.indexOf("待执行变更")).toBeLessThan(output.indexOf("已暂停的删除"));
  });
});

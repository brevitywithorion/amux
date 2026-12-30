import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveWorkspace: vi.fn(),
  listContextProjects: vi.fn(),
  mirrorLatestSession: vi.fn(),
  reconcileMirrorDuplicates: vi.fn(),
  engineLoaded: vi.fn(),
}));

vi.mock("../src/core/paths.js", () => ({
  HOME_DIR: "/unused/home",
  resolveWorkspace: mocks.resolveWorkspace,
}));
vi.mock("../src/core/engine.js", () => {
  mocks.engineLoaded();
  return { listContextProjects: mocks.listContextProjects };
});
vi.mock("../src/mirror/index.js", () => ({
  mirrorLatestSession: mocks.mirrorLatestSession,
  reconcileMirrorDuplicates: mocks.reconcileMirrorDuplicates,
}));
vi.mock("../src/projects/sync.js", () => ({
  syncProjects: vi.fn(),
  loadRegistry: vi.fn(),
  REGISTRY_FILE: "/unused/registry.json",
}));
vi.mock("../src/harness/registry.js", () => ({ getHarnesses: () => [] }));
vi.mock("../src/daemon/daemon.js", () => ({
  daemonPid: vi.fn(), HEALTH_FILE: "/unused/health", LOG_FILE: "/unused/log",
  runDaemon: vi.fn(), startDaemonDetached: vi.fn(), stopDaemon: vi.fn(),
}));
vi.mock("../src/daemon/service.js", () => ({
  installServices: vi.fn(), serviceInstalled: vi.fn(), stopService: vi.fn(),
}));
vi.mock("../src/dashboard/index.js", () => ({ startDashboard: vi.fn() }));
vi.mock("../src/dashboard/status.js", () => ({ getDashboardStatus: vi.fn() }));

describe("mirror scope options", () => {
  const originalArgv = process.argv;
  let logs: string[];
  let errors: string[];
  let exits: unknown[];

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    logs = [];
    errors = [];
    exits = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(""));
    });
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(""));
    });
    vi.spyOn(process, "exit").mockImplementation(((code?: string | number | null) => {
      exits.push(code);
    }) as typeof process.exit);
    mocks.resolveWorkspace.mockImplementation((ws?: string) => ws || "/resolved/default");
    mocks.listContextProjects.mockResolvedValue([{ name: "Project", roots: ["/resolved/all"] }]);
    mocks.reconcileMirrorDuplicates.mockResolvedValue({ antigravityDeleted: 0, codexArchived: 0 });
    mocks.mirrorLatestSession.mockResolvedValue({ sourceSessionId: "session-1", targetSessionId: "session-2", targetAgent: "codex", title: "Session", turnCount: 1 });
  });

  afterEach(() => {
    process.argv = originalArgv;
    vi.restoreAllMocks();
  });

  async function run(args: string[], invalid = false): Promise<void> {
    process.argv = [originalArgv[0], "amux", "mirror", ...args];
    await import("../src/cli.js");
    await vi.waitFor(() => {
      if (invalid) {
        if (mocks.mirrorLatestSession.mock.calls.length === 0 && exits.length === 0) {
          throw new Error("waiting for CLI");
        }
      } else {
        expect(mocks.mirrorLatestSession).toHaveBeenCalled();
      }
    });
    // Let the CLI finish handling errors, including any rejection from parsing.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const conflicts = [
    ["-a", "-w", "/projects/one"],
    ["-a", "--workspace", "/projects/one"],
    ["--all", "-w", "/projects/one"],
    ["--all", "--workspace", "/projects/one"],
    ["-w", "/projects/one", "-a"],
    ["-w", "/projects/one", "--all"],
    ["--workspace", "/projects/one", "-a"],
    ["--workspace", "/projects/one", "--all"],
    ["--workspace=/projects/one", "--all"],
    ["--all", "-w/projects/one"],
    ["-aw/projects/one"],
    ["--all", "--workspace="],
    ["-w", "", "-a"],
    ["--all", "--to", "codex", "--workspace", "/projects/项目 😀"],
  ];

  it.each(conflicts.map((args) => [args.join(" "), args] as const))(
    "rejects conflicting arguments: %s",
    async (_name, args) => {
      await run([...args], true);
      expect(exits).toEqual([1]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("Cannot combine -a/--all with -w/--workspace");
      expect(mocks.engineLoaded).not.toHaveBeenCalled();
      expect(mocks.listContextProjects).not.toHaveBeenCalled();
      expect(mocks.resolveWorkspace).not.toHaveBeenCalled();
      expect(mocks.reconcileMirrorDuplicates).not.toHaveBeenCalled();
      expect(mocks.mirrorLatestSession).not.toHaveBeenCalled();
    },
  );

  it.each([["-a"], ["--all"]])("mirrors all projects with %s", async (flag) => {
    await run([flag, "--from", "codex", "--to", "antigravity"]);
    expect(mocks.listContextProjects).toHaveBeenCalledOnce();
    expect(mocks.resolveWorkspace).not.toHaveBeenCalled();
    expect(mocks.reconcileMirrorDuplicates).toHaveBeenCalledOnce();
    expect(mocks.mirrorLatestSession).toHaveBeenCalledExactlyOnceWith({
      workspacePath: "/resolved/all", source: "codex", target: "antigravity",
    });
    expect(exits).toEqual([]);
  });

  const single: { name: string; args: string[]; workspace: string | undefined }[] = [
    { name: "default", args: [], workspace: undefined },
    { name: "short", args: ["-w", "/projects/one"], workspace: "/projects/one" },
    { name: "long", args: ["--workspace", "/projects/one"], workspace: "/projects/one" },
    { name: "equals", args: ["--workspace=/projects/one"], workspace: "/projects/one" },
    { name: "attached", args: ["-w/projects/one"], workspace: "/projects/one" },
    { name: "Unicode", args: ["-w", "/projects/项目 😀"], workspace: "/projects/项目 😀" },
    { name: "empty", args: ["--workspace="], workspace: "" },
  ];

  it.each(single)("preserves single-workspace selection: $name", async ({ args, workspace }) => {
    await run([...args, "--to", "codex"]);
    expect(mocks.resolveWorkspace).toHaveBeenCalledExactlyOnceWith(workspace);
    expect(mocks.listContextProjects).not.toHaveBeenCalled();
    expect(mocks.reconcileMirrorDuplicates).toHaveBeenCalledOnce();
    expect(mocks.mirrorLatestSession).toHaveBeenCalledExactlyOnceWith({
      workspacePath: workspace || "/resolved/default", source: undefined, target: "codex",
    });
      expect(exits).toEqual([]);
  });

  it("treats --all as a workspace value when supplied to --workspace", async () => {
    await run(["--workspace", "--all"]);
    expect(mocks.resolveWorkspace).toHaveBeenCalledExactlyOnceWith("--all");
    expect(mocks.listContextProjects).not.toHaveBeenCalled();
    expect(exits).toEqual([]);
  });
});

import { afterEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The two upstream sources are git submodules pinned at the commits recorded in
 * upstream.json. These tests read the gitlinks from the index, as `verify` does,
 * so they need neither network access nor initialized submodules.
 */

const ROOT = path.resolve(import.meta.dirname, "..");
const LIBRARIES = ["libsidplayfp", "libresidfp"] as const;
const upstream = JSON.parse(readFileSync(path.join(ROOT, "upstream.json"), "utf8"));
const hasGit = existsSync(path.join(ROOT, ".git"));

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function gitlink(cwd: string, library: string): string | undefined {
  const line = git(cwd, "ls-files", "-s", "--", `third_party/${library}`).trim();
  const match = /^160000 ([0-9a-f]{40}) 0\t/.exec(line);
  return match?.[1];
}

describe.skipIf(!hasGit)("upstream submodules in this checkout", () => {
  for (const library of LIBRARIES) {
    it(`${library} gitlink equals the commit pinned in upstream.json`, () => {
      expect(gitlink(ROOT, library)).toBe(upstream[library].commit);
    });
  }
});

describe("upstream.mjs verify and the submodule gitlinks", () => {
  const scratchDirs: string[] = [];

  afterEach(() => {
    for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A repository holding only what `verify` reads, with chosen gitlinks. */
  function scratchRepository(commits: Record<string, string | undefined>, withGit = true): string {
    const dir = mkdtempSync(path.join(tmpdir(), "upstream-submodules-"));
    scratchDirs.push(dir);
    mkdirSync(path.join(dir, "scripts"));
    mkdirSync(path.join(dir, "src"));
    cpSync(path.join(ROOT, "scripts", "upstream.mjs"), path.join(dir, "scripts", "upstream.mjs"));
    cpSync(path.join(ROOT, "upstream.json"), path.join(dir, "upstream.json"));
    cpSync(path.join(ROOT, "package.json"), path.join(dir, "package.json"));
    cpSync(path.join(ROOT, "src", "upstream-versions.ts"), path.join(dir, "src", "upstream-versions.ts"));
    if (!withGit) return dir;
    git(dir, "init", "--quiet");
    for (const [library, commit] of Object.entries(commits)) {
      if (commit) git(dir, "update-index", "--add", "--cacheinfo", `160000,${commit},third_party/${library}`);
    }
    return dir;
  }

  function verify(dir: string): { code: number; output: string } {
    try {
      const out = execFileSync("node", [path.join(dir, "scripts", "upstream.mjs"), "verify"], {
        cwd: dir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { code: 0, output: out };
    } catch (error) {
      const failure = error as { status?: number; stdout?: string; stderr?: string };
      return { code: failure.status ?? 1, output: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
    }
  }

  const pinned = { libsidplayfp: upstream.libsidplayfp.commit, libresidfp: upstream.libresidfp.commit };
  const otherCommit = "0123456789abcdef0123456789abcdef01234567";

  it("accepts gitlinks that equal the pinned commits", () => {
    expect(verify(scratchRepository(pinned)).code).toBe(0);
  });

  for (const library of LIBRARIES) {
    it(`rejects a ${library} gitlink that differs from upstream.json`, () => {
      const result = verify(scratchRepository({ ...pinned, [library]: otherCommit }));
      expect(result.code).toBe(1);
      expect(result.output).toContain(`third_party/${library} is at ${otherCommit}`);
      expect(result.output).toContain(upstream[library].commit);
    });

    it(`rejects a missing ${library} gitlink`, () => {
      const result = verify(scratchRepository({ ...pinned, [library]: undefined }));
      expect(result.code).toBe(1);
      expect(result.output).toContain(`third_party/${library} is not a submodule in the index`);
    });
  }

  it("skips the gitlink check in a tree without a .git, such as an unpacked tarball", () => {
    expect(verify(scratchRepository({}, false)).code).toBe(0);
  });
});

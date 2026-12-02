import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { goodPost, markdown } from "./helpers.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

describe("packaged CLI", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "blog-seo-kit-cli-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("exits zero for valid posts and warnings", async () => {
    await writeFile(join(dir, "post.md"), markdown({ ...goodPost, title: "Short" }));
    const result = run("check", dir);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("post.md: warning: title:");
    expect(result.stdout).toContain("1 posts in 1 files: 0 errors, 1 warnings");
  });

  it("prints each failing file, field and reason and exits one", async () => {
    await writeFile(join(dir, "bad.md"), markdown({ ...goodPost, description: "x".repeat(171), imageAlt: "" }));
    await writeFile(join(dir, "articles.json"), JSON.stringify([{ ...goodPost, date: "yesterday" }]));
    const result = run("check", dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("bad.md: error: description: Must be at most 170 characters");
    expect(result.stderr).toContain("bad.md: error: imageAlt: Must not be blank");
    expect(result.stderr).toContain("articles.json: error: [0].date:");
  });

  it("reports missing and empty directories as validation failures", () => {
    expect(run("check", dir).status).toBe(1);
    expect(run("check", join(dir, "missing")).status).toBe(1);
  });

  it("has help and rejects missing, unknown or surplus arguments", () => {
    expect(run("--help").status).toBe(0);
    for (const args of [[], ["check"], ["oops", dir], ["check", dir, "extra"]]) {
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("Usage:");
    }
  });
});

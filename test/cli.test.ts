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

  it("checks a site's Pages CMS config", () => {
    const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
    let result = run("check-pages", fixture("pages-collection.yml"));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Checked SEO fields in posts: 0 errors, 0 warnings.");
    result = run("check-pages", fixture("pages-dogwhiz-list.yml"), "--collection", "articles");
    expect(result.status).toBe(0);
    result = run("check-pages", fixture("pages-dogwhiz-legacy.yml"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('pages-dogwhiz-legacy.yml: error: articles.date: Renamed: "firstPublishedAt" must be named "date"');
    expect(result.stderr).toContain("articles.author: Missing");
    expect(run("check-pages", join(dir, "missing.yml")).status).toBe(1);
  });

  it("runs IndexNow without a request when the sitemaps match", async () => {
    const current = join(dir, "current.xml");
    const previous = join(dir, "previous.xml");
    const xml = "<urlset><url><loc>https://example.com/a</loc></url></urlset>";
    await writeFile(current, xml);
    await writeFile(previous, xml);
    const result = run("indexnow", "--host", "example.com", "--key", "test-key",
      "--key-location", "https://example.com/test-key.txt", "--current", current, "--previous", previous);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("1 current URL(s), 1 previous URL(s), 0 changed URL(s), 0 accepted URL(s), 0 failed URL(s)");
  });

  it("reports IndexNow input failures and usage errors", async () => {
    const base = ["indexnow", "--host", "example.com", "--key", "test-key", "--key-location", "https://example.com/test-key.txt"];
    let result = run(...base, "--current", join(dir, "missing.xml"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Cannot read current sitemap");
    const malformed = join(dir, "malformed.xml");
    await writeFile(malformed, "<urlset><loc>https://example.com/a</urlset>");
    result = run(...base, "--current", malformed);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Malformed XML");
    for (const args of [["indexnow"], [...base], [...base, "--current", "a.xml", "--bogus"]]) {
      result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("Usage:");
    }
  });

  it("has help and rejects missing, unknown or surplus arguments", () => {
    const help = run("--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("check-pages");
    expect(help.stdout).toContain("indexnow --host");
    for (const args of [[], ["check"], ["oops", dir], ["check", dir, "extra"], ["check-pages"],
      ["check-pages", "a.yml", "b.yml"], ["check-pages", "a.yml", "--collection"], ["check-pages", "a.yml", "--bogus"]]) {
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("Usage:");
    }
  });
});

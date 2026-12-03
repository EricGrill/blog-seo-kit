import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractReferences } from "../src/markdown.js";
import { postCheck, siteOriginExcludes } from "../src/post-check.js";
import { classify, nextRoutes } from "../src/site-paths.js";
import { goodPost, markdown } from "./helpers.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

async function write(root: string, path: string, content: string | Buffer) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
}

const post = (body: string, data: Record<string, unknown> = goodPost) => markdown(data).replace("# Body\n", body);

describe("extractReferences", () => {
  it("finds inline, reference, HTML and JSX links and images with lines, skipping code", () => {
    const source = [
      "---", "title: x", "---", "",
      "A [link](/blog/a \"title\") and ![alt text](./img.png).",
      "```md", "[in code](/missing) ![](/nope.png)", "```",
      "Inline `[code](/missing)` text.",
      "<img src=\"/a.png\">",
      "<Image",
      "  src=\"/b.png\"",
      "  alt=\"B\"",
      "/>",
      "A [ref][r] and ![ref image][i].",
      "",
      "[r]: https://example.org/page",
      "[i]: /i.png",
      "<a href='#top'>top</a> {/* [hidden](/x) */}",
    ].join("\n");
    expect(extractReferences(source)).toEqual([
      { kind: "link", url: "/blog/a", line: 5 },
      { kind: "image", url: "./img.png", line: 5, alt: "alt text" },
      { kind: "image", url: "/a.png", line: 10, alt: undefined, html: true },
      { kind: "image", url: "/b.png", line: 11, alt: "B", html: true },
      { kind: "link", url: "https://example.org/page", line: 15 },
      { kind: "image", url: "/i.png", line: 15, alt: "ref image" },
      { kind: "link", url: "#top", line: 19 },
    ]);
  });
});

describe("classify", () => {
  it("separates skipped, external, site and relative links", () => {
    expect(classify("mailto:a@b.c")).toEqual({ type: "skip" });
    expect(classify("#x")).toEqual({ type: "skip" });
    expect(classify("https://other.example/x")).toEqual({ type: "external", url: "https://other.example/x" });
    expect(classify("https://www.site.example/blog/a%20b?x=1", "https://site.example")).toEqual({ type: "root", path: "/blog/a b" });
    expect(classify("/blog/a#h")).toEqual({ type: "root", path: "/blog/a" });
    expect(classify("../x.md")).toEqual({ type: "relative", path: "../x.md" });
  });
});

describe("siteOriginExcludes", () => {
  it("excludes the site origin and its www. variant from lychee, and nothing else", () => {
    expect(siteOriginExcludes()).toEqual([]);
    const [pattern] = siteOriginExcludes("https://www.site.example/blog");
    // lychee uses Rust regex; strip the inline flag to test the rest with JS.
    expect(pattern!.startsWith("(?i)")).toBe(true);
    const regex = new RegExp(pattern!.slice(4), "i");
    for (const url of ["https://site.example/blog/new-post", "http://www.site.example", "https://WWW.Site.example/?x=1"]) expect(regex.test(url), url).toBe(true);
    for (const url of ["https://site.example.evil.test/x", "https://othersite.example/x", "https://sitexexample/x", "https://cdn.site.example/x"]) expect(regex.test(url), url).toBe(false);
  });
});

describe("postCheck", () => {
  let root: string;
  let base: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "blog-seo-kit-post-check-"));
    git(root, "init", "-q", "-b", "main");
    await write(root, "src/app/page.tsx", "export default function Page() {}\n");
    await write(root, "src/app/(marketing)/contact/page.tsx", "export default function Page() {}\n");
    await write(root, "src/app/blog/[slug]/page.tsx", "export default function Page() {}\n");
    await write(root, "src/app/sitemap.ts", "export default function sitemap() {}\n");
    await write(root, "public/images/aircraft.webp", "img");
    await write(root, "content/posts/existing.md", post("Old post.\n"));
    // A known problem in an old post must not block new work.
    await write(root, "content/posts/old-broken.md", post("[gone](/blog/never-existed)\n", { ...goodPost, description: "x".repeat(200) }));
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "base");
    base = git(root, "rev-parse", "HEAD").trim();
    git(root, "checkout", "-q", "-b", "post");
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  const commit = () => { git(root, "add", "."); git(root, "commit", "-q", "-m", "post"); };
  const check = (extra: Partial<Parameters<typeof postCheck>[0]> = {}) => postCheck({
    cwd: root, base, posts: ["content/posts"], links: "internal", vale: "off",
    routes: [{ prefix: "/blog/", dir: "content/posts" }], siteUrl: "https://site.example", ...extra,
  });

  it("passes a valid new post and checks only changed posts", async () => {
    await write(root, "content/posts/new.md", post([
      "See [the old post](/blog/existing/), [contact](/contact), [home](/), [sitemap](/sitemap.xml),",
      "[absolute](https://site.example/blog/existing), [relative](./existing.md) and [mail](mailto:x@y.z).",
      "![An aircraft](/images/aircraft.webp)", "",
    ].join("\n")));
    commit();
    const report = await check();
    expect(report.files).toEqual(["content/posts/new.md"]);
    expect(report.findings).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.head).toBe(git(root, "rev-parse", "HEAD").trim());
  });

  it("fails on a broken internal link and a too-long description, with lines", async () => {
    await write(root, "content/posts/bad.md", post("Intro.\n\nSee [missing](/blog/does-not-exist) and [page](/no-such-page).\n",
      { ...goodPost, description: "d".repeat(171) }));
    commit();
    const report = await check();
    expect(report.ok).toBe(false);
    expect(report.findings).toEqual([
      { check: "frontmatter", severity: "error", file: "content/posts/bad.md", line: 3, message: "description: Must be at most 170 characters" },
      expect.objectContaining({ check: "links", severity: "error", line: 14, message: expect.stringContaining("/blog/does-not-exist") }),
      expect.objectContaining({ check: "links", severity: "error", line: 14, message: expect.stringContaining("/no-such-page") }),
    ]);
  });

  it("requires alt text and image files that exist in the repository", async () => {
    await write(root, "content/posts/images.md", post("![](/images/aircraft.webp)\n\n<img src=\"./missing.png\" alt=\"Missing\">\n<img src=\"/images/aircraft.webp\" alt=\"\">\n<img src=\"/images/aircraft.webp\">\n",
      { ...goodPost, image: "/images/cover-missing.webp" }));
    commit();
    const report = await check();
    expect(report.findings.map((finding) => [finding.check, finding.line, finding.message])).toEqual([
      ["images", 9, "Cover image /images/cover-missing.webp: image file public/images/cover-missing.webp is not in the repository"],
      ["images", 13, "Image /images/aircraft.webp has no alt text"],
      ["images", 15, "Image ./missing.png: image file content/posts/missing.png is not in the repository"],
      // Line 16's HTML alt="" marks a decorative image and passes; line 17 has no alt at all.
      ["images", 17, "Image /images/aircraft.webp has no alt text"],
    ]);
  });

  it("accepts a declared generated post image only when its post exists", async () => {
    const cover = "https://site.example/blog/generated/share-image";
    await write(root, "content/posts/generated.md", post([
      "![Another post's card](/blog/existing/share-image)",
      "![Missing post's card](/blog/never-existed/share-image)",
      "![Undeclared name](/blog/existing/other-image)", "",
    ].join("\n"), { ...goodPost, image: cover }));
    commit();
    // Not declared: the kit cannot know a route handler serves these, so they fail as before.
    expect((await check()).findings.map((finding) => finding.message)).toEqual([
      `Cover image ${cover}: image file public/blog/generated/share-image is not in the repository`,
      "Image /blog/existing/share-image: image file public/blog/existing/share-image is not in the repository",
      "Image /blog/never-existed/share-image: image file public/blog/never-existed/share-image is not in the repository",
      "Image /blog/existing/other-image: image file public/blog/existing/other-image is not in the repository",
    ]);
    const report = await check({ generatedImages: ["share-image"] });
    expect(report.findings.map((finding) => [finding.check, finding.severity, finding.message])).toEqual([
      ["images", "error", "Image /blog/never-existed/share-image: no post content/posts/never-existed.md or .mdx for generated image share-image"],
      ["images", "error", "Image /blog/existing/other-image: image file public/blog/existing/other-image is not in the repository"],
    ]);
    // A generated image needs a declared post route to prove its post.
    expect((await check({ generatedImages: ["share-image"], routes: [] })).findings.filter((finding) => finding.check === "images")).toHaveLength(4);
  });

  it("does not let a dynamic route hide a missing post, and honours excludes", async () => {
    await write(root, "content/posts/x.md", post("[a](/blog/missing) [b](/legacy/redirected)\n"));
    commit();
    const report = await check({ routes: [], exclude: ["^/legacy/"] });
    expect(report.findings.map((finding) => finding.message)).toEqual([
      expect.stringContaining("Internal link /blog/missing does not resolve"),
    ]);
  });

  it("requires the checked-out commit and reports usage errors", async () => {
    await write(root, "content/posts/x.md", post("x\n"));
    commit();
    await expect(check({ head: base })).rejects.toThrow(/check out the exact commit/);
    await expect(check({ base: "no-such-ref" })).rejects.toThrow(/no-such-ref/);
    await expect(check({ posts: ["content/postz"] })).rejects.toThrow(/--posts content\/postz: .* does not exist/);
    await expect(check({ posts: ["content/posts", "posts"] })).rejects.toThrow(/--posts posts:/);
  });

  it("fails when Vale is required but the site has no .vale.ini", async () => {
    await write(root, "content/posts/x.md", post("x\n"));
    commit();
    const report = await check({ vale: "on" });
    expect(report.ok).toBe(false);
    expect(report.checks.find((outcome) => outcome.check === "prose")).toMatchObject({ status: "failed" });
    expect((await check({ vale: "auto" })).checks.find((outcome) => outcome.check === "prose")).toMatchObject({ status: "skipped" });
  });

  it("CLI accepts --generated-image and rejects a value that is not one path segment", async () => {
    await write(root, "content/posts/card.md", post("Fine.\n", { ...goodPost, image: "/blog/card/share-image" }));
    commit();
    const args = ["post-check", "--base", base, "--posts", "content/posts", "--links", "internal", "--vale", "off", "--route", "/blog/=content/posts"];
    const run = (...extra: string[]) => spawnSync(process.execPath, [cli, ...args, ...extra], { cwd: root, encoding: "utf8" });
    expect(run().status).toBe(1);
    expect(run("--generated-image", "share-image").status).toBe(0);
    const bad = run("--generated-image", "blog/share-image");
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("--generated-image blog/share-image: expected one path segment");
  });

  it("CLI prints a file:line report and exits 0, 1 or 2", async () => {
    await write(root, "content/posts/ok.md", post("Fine.\n"));
    commit();
    const args = ["post-check", "--base", base, "--posts", "content/posts", "--links", "internal", "--vale", "off", "--route", "/blog/=content/posts"];
    let result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Result: PASS: 0 error(s), 0 warning(s).");
    await write(root, "content/posts/ok.md", post("[x](/blog/nope)\n"));
    commit();
    result = spawnSync(process.execPath, [cli, ...args, "--json", join(root, "report.json")], { cwd: root, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("content/posts/ok.md:13: error: links: Internal link /blog/nope does not resolve");
    expect(result.stdout).toContain("Result: FAIL: 1 error(s), 0 warning(s).");
    for (const bad of [["post-check"], ["post-check", "--base", base], [...args, "--vale", "maybe"], [...args, "--route", "nope"], [...args, "--bogus"],
      ["post-check", "--base", base, "--posts", "content/postz", "--links", "internal", "--vale", "off"]]) {
      expect(spawnSync(process.execPath, [cli, ...bad], { cwd: root, encoding: "utf8" }).status).toBe(2);
    }
    // Run from a subdirectory with a path relative to it: a usage error, not a vacuous pass.
    result = spawnSync(process.execPath, [cli, "post-check", "--base", base, "--posts", "posts", "--links", "internal", "--vale", "off"], { cwd: join(root, "content"), encoding: "utf8" });
    expect(result.status, result.stdout).toBe(2);
    expect(result.stderr).toContain("relative to the repository root");
  });
});

describe("nextRoutes", () => {
  it("lists static app and pages routes only", async () => {
    const root = await mkdtemp(join(tmpdir(), "blog-seo-kit-routes-"));
    try {
      await write(root, "app/(group)/about/page.tsx", "");
      await write(root, "app/feed.xml/route.ts", "");
      await write(root, "app/_private/page.tsx", "");
      await write(root, "app/blog/[slug]/page.tsx", "");
      await write(root, "app/robots.ts", "");
      await write(root, "pages/legal/index.tsx", "");
      await write(root, "pages/api/x.ts", "");
      expect([...nextRoutes(root)].sort()).toEqual(["/about", "/feed.xml", "/legal", "/robots.txt"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

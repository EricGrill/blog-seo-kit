import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { postSchema, validatePosts } from "../src/index.js";
import { goodPost, markdown } from "./helpers.js";

describe("validatePosts", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "blog-seo-kit-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
  const write = (name: string, content: string) => writeFile(join(dir, name), content);

  it("checks both SplitDinner languages, MDX, YAML multiline values, BOM and CRLF", async () => {
    await mkdir(join(dir, "sr"));
    await write("same-slug.md", markdown());
    await write("sr/same-slug.md", "\uFEFF" + markdown().replaceAll("\n", "\r\n"));
    await write("post.mdx", markdown() + "import x from 'never-execute-me';\n<Component />\n---\n");
    const result = await validatePosts(dir);
    expect(result).toEqual({ valid: true, filesChecked: 3, postsChecked: 3, issues: [] });
  });

  it("checks every JSON article and leaves unrelated JSON and source files alone", async () => {
    await write("articles.json", JSON.stringify([goodPost, { ...goodPost, title: "x".repeat(71) }]));
    await write("sources.json", "this is not a post");
    await write("example.test.ts", "throw new Error('not a post')");
    const result = await validatePosts(dir);
    expect(result.valid).toBe(false);
    expect(result.filesChecked).toBe(1);
    expect(result.postsChecked).toBe(2);
    expect(result.issues).toEqual([expect.objectContaining({ file: join(dir, "articles.json"), field: "[1].title", severity: "error" })]);
  });

  it("accepts explicit JSON files (object or array) and Markdown files", async () => {
    for (const [name, content] of [["one.json", JSON.stringify(goodPost)], ["many.json", JSON.stringify([goodPost])], ["one.md", markdown()]]) {
      await write(name!, content!);
      expect((await validatePosts(join(dir, name!))).valid).toBe(true);
    }
  });

  it("keeps validating other files after malformed YAML/JSON and missing fences", async () => {
    await write("bad.md", "---\ntitle: [broken\n---\n");
    await write("articles.json", "{broken");
    await write("missing.md", "# No frontmatter");
    await write("unclosed.md", "---\ntitle: Unclosed\n");
    await write("good.md", markdown());
    const result = await validatePosts(dir);
    expect(result.valid).toBe(false);
    expect(result.filesChecked).toBe(5);
    expect(result.postsChecked).toBe(1);
    expect(result.issues).toHaveLength(4);
    expect(result.issues.every((issue) => issue.file && issue.field && issue.reason)).toBe(true);
  });

  it("rejects duplicate YAML keys, non-map frontmatter, and non-object articles", async () => {
    await write("duplicate.md", "---\ntitle: First\ntitle: Second\n---\n");
    await write("list.md", "---\n- not a post\n---\n");
    await write("articles.json", JSON.stringify([null, 1, goodPost]));
    const result = await validatePosts(dir);
    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(4);
  });

  it("keeps warnings nonfatal and does not skip drafts", async () => {
    await write("warn.md", markdown({ ...goodPost, title: "Short title", draft: true }));
    expect((await validatePosts(dir)).valid).toBe(true);
    await write("bad.md", markdown({ ...goodPost, draft: true, imageAlt: "" }));
    const result = await validatePosts(dir);
    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => issue.severity)).toEqual(["error", "warning"]);
  });

  it("fails for missing paths, empty directories/lists and unsupported explicit files", async () => {
    expect((await validatePosts(dir)).valid).toBe(false);
    expect((await validatePosts(join(dir, "missing"))).issues[0]?.field).toBe("path");
    await write("articles.json", "[]");
    expect((await validatePosts(dir)).valid).toBe(false);
    await write("file.txt", "text");
    expect((await validatePosts(join(dir, "file.txt"))).valid).toBe(false);
  });

  it("honors exact exclusions and ignores hidden files, dependencies and symlinks", async () => {
    await write("good.md", markdown());
    await write("README.md", "Notes");
    await write(".hidden.md", "Not a post");
    await mkdir(join(dir, "node_modules"));
    await write("node_modules/bad.md", "Not a post");
    await symlink(dir, join(dir, "loop"));
    const result = await validatePosts(dir, { exclude: ["README.md"] });
    expect(result).toEqual({ valid: true, filesChecked: 1, postsChecked: 1, issues: [] });
  });

  it("runs site-specific refinements", async () => {
    await write("post.md", markdown({ ...goodPost, excerpt: "Different" }));
    const schema = postSchema.refine((post) => post.excerpt === post.description, { path: ["excerpt"], message: "Must match description" });
    expect((await validatePosts(dir, { schema })).issues[0]?.field).toBe("excerpt");
  });
});

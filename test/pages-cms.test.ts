import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { checkPagesConfig, checkPagesConfigText, postFields, type PagesField } from "../src/pages-cms.js";
import { postSchema } from "../src/schema.js";
import { goodPost } from "./helpers.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const fullPost = { ...goodPost, updated: "2026-12-03", canonical: "https://example.com/a", draft: false };

/** A `.pages.yml` with one posts collection holding the given fields. */
function config(fields: unknown[], extra: Record<string, unknown> = {}): string {
  return stringify({
    content: [{ name: "posts", label: "Posts", type: "collection", path: "content/blog", fields, ...extra }],
  });
}
const site = (...extra: Record<string, unknown>[]) => [...postFields(), ...extra];
const errors = (text: string) => checkPagesConfigText(text).issues.filter((i) => i.severity === "error");

describe("pages-cms/post-fields.yml", () => {
  const block = postFields();
  const byName = Object.fromEntries(block.map((f) => [f.name, f])) as Record<string, PagesField>;

  it("lists every schema field, in schema order", () => {
    expect(block.map((f) => f.name)).toEqual(Object.keys(postSchema.shape));
  });

  it("marks a field required exactly when the schema requires it", () => {
    for (const field of block) {
      const { [field.name]: _omitted, ...rest } = fullPost as Record<string, unknown>;
      expect(field.required === true, field.name).toBe(!postSchema.safeParse(rest).success);
    }
  });

  it("gives every field a label and help text", () => {
    for (const field of block) {
      expect(typeof field.label, field.name).toBe("string");
      expect(String(field.description).length, field.name).toBeGreaterThan(10);
    }
  });

  it("states the SEO length ranges and enforces the hard limits", () => {
    expect(byName.title!.description).toContain("30–60 characters");
    expect(byName.description!.description).toContain("110–160 characters");
    expect(byName.title!.options).toEqual({ maxlength: 70 });
    expect(byName.description!.options).toEqual({ maxlength: 170 });
    expect(postSchema.safeParse({ ...goodPost, title: "x".repeat(70) }).success).toBe(true);
    expect(postSchema.safeParse({ ...goodPost, title: "x".repeat(71) }).success).toBe(false);
    expect(postSchema.safeParse({ ...goodPost, description: "x".repeat(171) }).success).toBe(false);
  });

  it("uses the right widget for each field", () => {
    expect(byName.date).toMatchObject({ type: "date", options: { format: "yyyy-MM-dd" } });
    expect(byName.updated).toMatchObject({ type: "date", default: "", options: { format: "yyyy-MM-dd" } });
    expect(byName.image!.type).toBe("image");
    expect(byName.draft!.type).toBe("boolean");
    expect(byName.tags!.list).toEqual({ min: 1, max: 5 });
    expect(postSchema.safeParse({ ...goodPost, tags: Array(6).fill("t") }).success).toBe(false);
  });

  it("has a canonical pattern that agrees with the schema", () => {
    const regex = new RegExp((byName.canonical!.pattern as { regex: string }).regex);
    expect(regex.test("https://example.com/post")).toBe(true);
    expect(regex.test("/post")).toBe(false);
    expect(postSchema.safeParse({ ...goodPost, canonical: "/post" }).success).toBe(false);
  });

  it("leaves draft without a default so PostForge skeletons start as drafts", () => {
    expect(byName.draft!.default).toBeUndefined();
  });

  it("ships the same block that the file contains", async () => {
    const text = await readFile(new URL("../pages-cms/post-fields.yml", import.meta.url), "utf8");
    expect(parse(text)).toEqual(block);
  });
});

describe("checkPagesConfig fixtures", () => {
  it("accepts a collection site with the block first and site fields below", async () => {
    const report = await checkPagesConfig(fixture("pages-collection.yml"));
    expect(report).toEqual({ valid: true, collections: ["posts"], issues: [] });
  });

  it("accepts DogWhiz's list file shape", async () => {
    const report = await checkPagesConfig(fixture("pages-dogwhiz-list.yml"));
    expect(report).toEqual({ valid: true, collections: ["articles"], issues: [] });
  });

  it("reports renamed and missing fields in DogWhiz's current shape", async () => {
    const report = await checkPagesConfig(fixture("pages-dogwhiz-legacy.yml"));
    expect(report.valid).toBe(false);
    const reasons = Object.fromEntries(report.issues.filter((i) => i.severity === "error").map((i) => [i.field, i.reason]));
    expect(reasons.date).toBe('Renamed: "firstPublishedAt" must be named "date"');
    expect(reasons.image).toBe('Renamed: "heroImage" must be named "image"');
    expect(reasons.author).toBe("Missing");
    expect(reasons.tags).toBe("Missing");
    expect(reasons.imageAlt).toContain('type is "text"');
    expect(reasons.fields).toContain("must be the first fields");
  });

  it("reports an unreadable file", async () => {
    const report = await checkPagesConfig(fixture("missing.yml"));
    expect(report.valid).toBe(false);
    expect(report.issues[0]!.reason).toContain("ENOENT");
  });
});

describe("checkPagesConfigText", () => {
  it("requires the SEO fields before site fields", () => {
    const text = config([{ name: "slug", type: "string" }, ...postFields()]);
    expect(errors(text).map((i) => i.field)).toEqual(["fields"]);
  });

  it("requires block order", () => {
    const [title, description, ...rest] = postFields();
    expect(errors(config([description, title, ...rest])).map((i) => i.field)).toEqual(["fields"]);
  });

  it("finds case, dash and underscore variants as renames", () => {
    const fields = site().map((f) => (f.name === "imageAlt" ? { ...f, name: "image_alt" } : f));
    expect(errors(config(fields))).toContainEqual(expect.objectContaining({
      field: "imageAlt", reason: 'Renamed: "image_alt" must be named "imageAlt"',
    }));
  });

  it("tolerates a legacy field kept as a site extra when the shared name exists", () => {
    expect(errors(config(site({ name: "excerpt", type: "string" })))).toEqual([]);
  });

  it("treats label and help text changes as warnings", () => {
    const fields = site().map((f) => (f.name === "author" ? { ...f, label: "Writer", description: undefined } : f));
    const report = checkPagesConfigText(config(fields));
    expect(report.valid).toBe(true);
    expect(report.issues.map((i) => [i.severity, i.field])).toEqual([["warning", "author"], ["warning", "author"]]);
  });

  it("treats widget, required, list and option changes as errors", () => {
    const changes: Record<string, Record<string, unknown>> = {
      date: { type: "string" },
      author: { required: false },
      tags: { list: true },
      title: { options: { maxlength: 90 } },
      draft: { default: false },
    };
    const fields = postFields().map((f) => ({ ...f, ...changes[f.name] }));
    expect(errors(config(fields)).map((i) => i.field).sort()).toEqual(Object.keys(changes).sort());
  });

  it("allows a site media folder on image only", () => {
    const fields = site().map((f) => (f.name === "image" ? { ...f, options: { media: "images", path: "public/images/blog" } } : f));
    expect(errors(config(fields))).toEqual([]);
    const bad = site().map((f) => (f.name === "author" ? { ...f, options: { media: "images" } } : f));
    expect(errors(config(bad)).map((i) => i.field)).toEqual(["author"]);
  });

  it("checks every posts-like collection, including grouped ones", () => {
    const text = stringify({
      content: [
        { name: "pages", type: "collection", path: "content/pages", fields: [{ name: "title", type: "string" }] },
        { name: "blog", type: "group", items: [
          { name: "posts-en", type: "collection", path: "src/content/blog", fields: postFields() },
          { name: "posts-sr", type: "collection", path: "src/content/blog/sr", fields: [{ name: "title" }] },
        ] },
      ],
    });
    const report = checkPagesConfigText(text);
    expect(report.collections).toEqual(["posts-en", "posts-sr"]);
    expect(new Set(report.issues.map((i) => i.collection))).toEqual(new Set(["posts-sr"]));
  });

  it("falls back to the first collection when none looks like posts", () => {
    const text = stringify({ content: [{ name: "entries", type: "collection", fields: postFields() }] });
    expect(checkPagesConfigText(text)).toMatchObject({ valid: true, collections: ["entries"] });
  });

  it("checks only the named collections", () => {
    const text = stringify({
      content: [
        { name: "posts", type: "collection", fields: [] },
        { name: "journal", type: "collection", fields: postFields() },
      ],
    });
    expect(checkPagesConfigText(text, { collections: ["journal"] })).toMatchObject({ valid: true, collections: ["journal"] });
    const missing = checkPagesConfigText(text, { collections: ["nope"] });
    expect(missing.valid).toBe(false);
    expect(missing.issues[0]!.reason).toContain("found: posts, journal");
  });

  it("ignores non-list files and reports configs without posts", () => {
    const text = stringify({ content: [{ name: "settings", type: "file", path: "site.json", fields: postFields() }] });
    expect(checkPagesConfigText(text).issues[0]!.reason).toContain("No collection");
    expect(checkPagesConfigText("content: [").valid).toBe(false);
    expect(checkPagesConfigText(config([])).issues[0]!.reason).toContain("Has no fields");
  });

  it("returns a fresh copy of the block", () => {
    postFields()[0]!.name = "changed";
    expect(postFields()[0]!.name).toBe("title");
  });

  it("checks a temp file path end to end", async () => {
    const dir = await mkdtemp(join(tmpdir(), "blog-seo-kit-pages-"));
    try {
      const file = join(dir, ".pages.yml");
      await writeFile(file, config(site({ name: "body", type: "code" })));
      expect((await checkPagesConfig(file)).valid).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

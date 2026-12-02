import { describe, expect, it } from "vitest";
import { getPostWarnings, postSchema, validatePost, type Post } from "../src/schema.js";
import { goodPost } from "./helpers.js";

describe("shared frontmatter", () => {
  it("infers the parsed type, defaults draft, and retains site fields without requiring slug", () => {
    const post: Post = postSchema.parse({ ...goodPost, excerpt: goodPost.description, order: 0 });
    expect(post.draft).toBe(false);
    expect(post.excerpt).toBe(goodPost.description);
    expect(post.order).toBe(0);
    expect(post).not.toHaveProperty("slug");
    expect(getPostWarnings(post)).toEqual([]);
  });

  it.each(["title", "description", "date", "author", "tags", "image", "imageAlt"])("requires %s", (field) => {
    const input: Record<string, unknown> = { ...goodPost };
    delete input[field];
    const result = validatePost(input);
    expect(result.success).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ field, severity: "error" }));
  });

  it.each(["title", "description", "author", "image", "imageAlt"])("rejects blank and wrong-type %s", (field) => {
    for (const value of ["", " \n ", 123, null, [], {}]) {
      expect(postSchema.safeParse({ ...goodPost, [field]: value }).success).toBe(false);
    }
  });

  it.each([
    ["title", 29, "warning"], ["title", 30, "ok"], ["title", 60, "ok"],
    ["title", 61, "warning"], ["title", 70, "warning"], ["title", 71, "error"],
    ["description", 109, "warning"], ["description", 110, "ok"], ["description", 160, "ok"],
    ["description", 161, "warning"], ["description", 170, "warning"], ["description", 171, "error"],
  ])("%s length %i is %s", (field, size, severity) => {
    const result = validatePost({ ...goodPost, [field]: "x".repeat(Number(size)) });
    expect(result.success).toBe(severity !== "error");
    expect(result.issues).toEqual(severity === "ok" ? [] : [expect.objectContaining({ field, severity })]);
  });

  it("counts Unicode code points and preserves text", () => {
    const title = "✈️".repeat(20); // 40 code points, including variation selectors
    const input = { ...goodPost, title };
    expect(validatePost(input).issues).toEqual([]);
    expect(postSchema.parse(input).title).toBe(title);
    expect(validatePost({ ...goodPost, title: "🚀".repeat(60) }).issues).toEqual([]);
  });

  it.each(["date", "updated"])("validates calendar dates in %s without coercion", (field) => {
    for (const value of ["2024-02-29", "2026-12-31"]) {
      expect(postSchema.safeParse({ ...goodPost, [field]: value }).success).toBe(true);
    }
    for (const value of ["2025-02-29", "2026-04-31", "2026-13-01", "2026-00-01", "12/02/2026", "2026-2-1", "2026-12-02T00:00:00Z", new Date(), null, ""]) {
      expect(postSchema.safeParse({ ...goodPost, [field]: value }).success).toBe(false);
    }
  });

  it("allows omission of updated and canonical", () => {
    const post = postSchema.parse(goodPost);
    expect(post.updated).toBeUndefined();
    expect(post.canonical).toBeUndefined();
  });

  it("requires 1–5 nonblank string tags", () => {
    for (const tags of [["a"], ["a", "b", "c", "d", "e"]]) {
      expect(postSchema.safeParse({ ...goodPost, tags }).success).toBe(true);
    }
    for (const tags of [[], ["a", "b", "c", "d", "e", "f"], [""], [" "], [1], [{ name: "a" }], "a", null]) {
      expect(postSchema.safeParse({ ...goodPost, tags }).success).toBe(false);
    }
    expect(validatePost({ ...goodPost, tags: ["ok", ""] }).issues[0]?.field).toBe("tags.1");
  });

  it.each(["/images/cover.webp", "images/cover.png", "./cover.jpg", "../cover.jpg", "https://cdn.example.com/cover.png", "http://localhost/cover.png"])("accepts image %s", (image) => {
    expect(postSchema.safeParse({ ...goodPost, image }).success).toBe(true);
  });

  it.each(["javascript:alert(1)", "data:image/png;base64,abc", "https://", "//cdn.example.com/a.png", "/", "..", "x\u0000.png", "C:\\x.png"])("rejects image %s", (image) => {
    expect(postSchema.safeParse({ ...goodPost, image }).success).toBe(false);
  });

  it("requires imageAlt even for a draft", () => {
    expect(postSchema.safeParse({ ...goodPost, draft: true, imageAlt: undefined }).success).toBe(false);
  });

  it.each(["https://example.com/blog/post", "http://example.com/", "https://example.com:8443/blog?q=1"])("accepts canonical %s", (canonical) => {
    expect(postSchema.safeParse({ ...goodPost, canonical }).success).toBe(true);
  });

  it.each(["/blog/post", "//example.com/blog", "example.com/blog", "https://", "https:example.com", "mailto:a@example.com", "javascript:alert(1)", "https://example.com/has space", " https://example.com", null, ""])("rejects canonical %s", (canonical) => {
    expect(postSchema.safeParse({ ...goodPost, canonical }).success).toBe(false);
  });

  it("accepts only boolean draft values", () => {
    for (const draft of [true, false]) expect(postSchema.parse({ ...goodPost, draft }).draft).toBe(draft);
    for (const draft of ["false", 0, null]) expect(postSchema.safeParse({ ...goodPost, draft }).success).toBe(false);
  });

  it("supports Aircraft Spa's description/excerpt constraint locally", () => {
    const schema = postSchema.refine((post) => post.excerpt === post.description, {
      path: ["excerpt"], message: "Must be the same sentence as description",
    });
    expect(validatePost({ ...goodPost, excerpt: goodPost.description }, schema).success).toBe(true);
    expect(validatePost({ ...goodPost, excerpt: "Different sentence" }, schema).issues[0]?.field).toBe("excerpt");
  });

  it("reports errors and warnings together and handles non-object input", () => {
    const result = validatePost({ ...goodPost, author: undefined, title: "Short" });
    expect(result.issues.map((issue) => issue.severity)).toEqual(["error", "warning"]);
    for (const input of [null, false, "text", []]) expect(validatePost(input).success).toBe(false);
  });
});

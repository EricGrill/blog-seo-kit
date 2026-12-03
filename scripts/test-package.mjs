import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Exercise the artifact consumers install, not a symlink to the source checkout.
const consumer = await mkdtemp(join(tmpdir(), "blog-seo-kit-package-"));
try {
  const [artifact] = JSON.parse(execFileSync("npm", [
    "pack", "--json", "--ignore-scripts", "--pack-destination", consumer,
  ], { encoding: "utf8" }));
  await writeFile(join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }));
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", join(consumer, artifact.filename)], {
    cwd: consumer, stdio: "pipe",
  });
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from 'node:assert/strict';
    import { postMetadata, postJsonLd, blogSitemap, robotsConfig } from 'blog-seo-kit/next';
    import { validatePosts, postCheck } from 'blog-seo-kit';
    assert.equal(typeof postCheck, 'function');
    import { postSchema, validatePost } from 'blog-seo-kit/schema';
    await assert.rejects(() => import('next'), { code: 'ERR_MODULE_NOT_FOUND' });
    assert.equal(typeof postMetadata, 'function');
    assert.equal(typeof postJsonLd, 'function');
    assert.equal(typeof blogSitemap, 'function');
    assert.equal(typeof robotsConfig, 'function');
    assert.equal(typeof validatePosts, 'function');
    assert.equal(typeof postSchema.parse, 'function');
    assert.equal(typeof validatePost, 'function');
    import { postFields, checkPagesConfigText } from 'blog-seo-kit';
    import { readFileSync } from 'node:fs';
    import { createRequire } from 'node:module';
    assert.equal(postFields()[0].name, 'title');
    const block = readFileSync(createRequire(import.meta.url).resolve('blog-seo-kit/pages-cms/post-fields.yml'), 'utf8');
    assert.match(block, /name: imageAlt/);
    assert.equal(checkPagesConfigText('content: [{name: posts, type: collection, fields: []}]').valid, false);
  `], { cwd: consumer, stdio: "pipe" });

  const post = {
    title: "A practical guide to caring for aircraft",
    description: "Learn how to care for your aircraft with practical cleaning steps, a simple maintenance schedule, and advice for protecting its finish.",
    date: "2026-12-02", author: "Eric Grill", tags: ["aircraft"],
    image: "/images/aircraft.webp", imageAlt: "An aircraft outside its hangar",
  };
  const file = join(consumer, "articles.json");
  const bin = join(consumer, "node_modules", ".bin", "blog-seo-kit");
  await writeFile(file, JSON.stringify([post]));
  let result = spawnSync(bin, ["check", file], { cwd: consumer, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.match(result.stdout, /1 posts in 1 files: 0 errors, 0 warnings/);
  await writeFile(file, JSON.stringify([{ ...post, title: "x".repeat(71) }]));
  result = spawnSync(bin, ["check", file], { cwd: consumer, encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /articles\.json: error: \[0\]\.title: Must be at most 70 characters/);
  result = spawnSync(bin, ["--help"], { cwd: consumer, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /blog-seo-kit post-check --base <ref> --posts <path>/);
  result = spawnSync(bin, ["post-check"], { cwd: consumer, encoding: "utf8" });
  assert.equal(result.status, 2, result.stderr);
  console.log("Packed package imports and installed CLI passed.");
} finally {
  await rm(consumer, { recursive: true, force: true });
}

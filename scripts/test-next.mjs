import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Build a real App Router consumer of the packed artifact and inspect its output.
const version = process.env.NEXT_TEST_VERSION ?? "16.4.6";
const consumer = await mkdtemp(join(tmpdir(), "blog-seo-kit-next-"));
const run = (command, args) => execFileSync(command, args, {
  cwd: consumer,
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  stdio: "pipe",
});
try {
  const [artifact] = JSON.parse(execFileSync("npm", [
    "pack", "--json", "--ignore-scripts", "--pack-destination", consumer,
  ], { encoding: "utf8" }));
  await writeFile(join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund",
    join(consumer, artifact.filename), `next@${version}`, "react@^19", "react-dom@^19",
    "typescript@^5", "@types/react@^19", "@types/node@^22"]);
  await mkdir(join(consumer, "app/articles/[slug]"), { recursive: true });
  await writeFile(join(consumer, "next.config.mjs"), `export default { output: 'export', experimental: { cpus: 1 } };`);
  await writeFile(join(consumer, "app/layout.tsx"), `
    import type { ReactNode } from 'react';
    export default function Layout({ children }: { children: ReactNode }) {
      return <html lang="en"><body>{children}</body></html>;
    }
  `);
  await writeFile(join(consumer, "app/data.ts"), `
    import { postSchema, type Post } from 'blog-seo-kit/schema';
    import type { SiteConfig } from 'blog-seo-kit/next';
    export const post = { ...postSchema.parse({
      title: 'A practical guide to caring for aircraft',
      description: 'Learn how to care for your aircraft with practical cleaning steps, a simple maintenance schedule, and advice for protecting its finish.',
      date: '2026-11-20', updated: '2026-12-02', author: 'Example Author',
      tags: ['aircraft'], image: '/images/aircraft.webp', imageAlt: 'Aircraft outside a hangar'
    }), slug: 'Flight-Notes' };
    export const site: SiteConfig<Post & { slug: string }> = {
      domain: 'https://www.example.com', name: 'Aircraft Journal', defaultAuthor: 'Example Author',
      defaultOgImage: '/og.png', logo: '/logo.png',
      postUrl: (p) => 'https://www.example.com/articles/' + p.slug + '/',
    };
  `);
  await writeFile(join(consumer, "app/articles/[slug]/page.tsx"), `
    import type { Metadata } from 'next';
    import { postMetadata, postJsonLd } from 'blog-seo-kit/next';
    import { post, site } from '../../data';
    export function generateStaticParams() { return [{ slug: post.slug }]; }
    export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
      await params;
      return postMetadata(post, site);
    }
    export default function Page() {
      return <><h1>{post.title}</h1><script type="application/ld+json" dangerouslySetInnerHTML={{
        __html: JSON.stringify(postJsonLd(post, site)).replace(/</g, '\\\\u003c')
      }} /></>;
    }
  `);
  await writeFile(join(consumer, "app/sitemap.ts"), `
    import type { MetadataRoute } from 'next';
    import { blogSitemap } from 'blog-seo-kit/next';
    import { post, site } from './data';
    export const dynamic = 'force-static';
    export default function sitemap(): MetadataRoute.Sitemap {
      return blogSitemap([post, { ...post, slug: 'private-draft', draft: true }], site);
    }
  `);
  await writeFile(join(consumer, "app/robots.ts"), `
    import type { MetadataRoute } from 'next';
    import { robotsConfig } from 'blog-seo-kit/next';
    import { site } from './data';
    export const dynamic = 'force-static';
    export default function robots(): MetadataRoute.Robots { return robotsConfig(site); }
  `);
  const args = ["node_modules/next/dist/bin/next", "build"];
  if (Number(version.split(".")[0]) >= 16) args.push("--webpack");
  run(process.execPath, args);
  const html = await readFile(join(consumer, "out/articles/Flight-Notes.html"), "utf8");
  assert.match(html, /<title>A practical guide to caring for aircraft<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/www.example.com\/articles\/Flight-Notes\/"\/>/);
  assert.match(html, /<meta property="og:url" content="https:\/\/www.example.com\/articles\/Flight-Notes\/"\/>/);
  assert.match(html, /<meta property="article:published_time" content="2026-11-20"\/>/);
  assert.match(html, /<meta property="article:modified_time" content="2026-12-02"\/>/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image"\/>/);
  assert.match(html, /<meta property="og:image:alt" content="Aircraft outside a hangar"\/>/);
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.deepEqual(graph["@graph"].map((node) => node["@type"]), ["BlogPosting", "BreadcrumbList"]);
  assert.equal(graph["@graph"][0].url, "https://www.example.com/articles/Flight-Notes/");
  const sitemap = await readFile(join(consumer, "out/sitemap.xml"), "utf8");
  assert.match(sitemap, /<loc>https:\/\/www.example.com\/articles\/Flight-Notes\/<\/loc>/);
  assert.match(sitemap, /<lastmod>2026-12-02<\/lastmod>/);
  assert.doesNotMatch(sitemap, /private-draft/);
  const robots = await readFile(join(consumer, "out/robots.txt"), "utf8");
  assert.match(robots, /User-Agent: \*\nAllow: \/\n/);
  assert.match(robots, /Sitemap: https:\/\/www.example.com\/sitemap.xml/);
  console.log(`Next.js ${version}: packed imports, typecheck, production build, metadata, JSON-LD, sitemap and robots passed.`);
} catch (error) {
  if (error.stdout) process.stderr.write(error.stdout);
  if (error.stderr) process.stderr.write(error.stderr);
  throw error;
} finally {
  await rm(consumer, { recursive: true, force: true });
}

import { describe, expect, it } from "vitest";
import type { Metadata, MetadataRoute } from "next";
import type { BlogPosting, BreadcrumbList, Graph } from "schema-dts";
import { postSchema } from "../src/schema.js";
import { blogSitemap, postJsonLd, postMetadata, robotsConfig, type SeoPost, type SiteConfig } from "../src/next.js";
import { goodPost } from "./helpers.js";

const post = { ...postSchema.parse(goodPost), slug: "aircraft-care" };
const site = {
  domain: "https://www.example.com",
  name: "Aircraft Journal",
  defaultAuthor: { name: "Eric Grill", url: "https://www.example.com/about" },
  defaultOgImage: "/images/default.webp",
  logo: "/logo.png",
  postUrl: (p: typeof post) => `https://www.example.com/articles/${p.slug}`,
} satisfies SiteConfig<typeof post>;

// These assignments also typecheck the public contract against Next and schema-dts.
const metadata: Metadata = postMetadata(post, site);
const sitemap: MetadataRoute.Sitemap = blogSitemap([post], site);
const robots: MetadataRoute.Robots = robotsConfig(site);
const graph: Graph = postJsonLd(post, site);
const [article, breadcrumb]: [BlogPosting, BreadcrumbList] = postJsonLd(post, site)["@graph"];

describe("postMetadata", () => {
  it("shares article fields, images and author across built-in metadata surfaces", () => {
    expect(metadata).toEqual({
      title: post.title,
      description: post.description,
      authors: [{ name: "Eric Grill", url: "https://www.example.com/about" }],
      alternates: { canonical: "https://www.example.com/articles/aircraft-care" },
      openGraph: {
        type: "article", title: post.title, description: post.description,
        url: "https://www.example.com/articles/aircraft-care", siteName: site.name,
        images: [{ url: "https://www.example.com/images/aircraft.webp", alt: post.imageAlt }],
        publishedTime: post.date, modifiedTime: post.date,
        authors: [post.author], tags: post.tags,
      },
      twitter: {
        card: "summary_large_image", title: post.title, description: post.description,
        images: [{ url: "https://www.example.com/images/aircraft.webp", alt: post.imageAlt }],
      },
    });
  });

  it("uses real edits consistently without consulting the build date", () => {
    const edited = { ...post, updated: "2026-12-03" };
    expect(postMetadata(edited, site).openGraph).toMatchObject({ publishedTime: post.date, modifiedTime: edited.updated });
    expect(postJsonLd(edited, site)["@graph"][0]).toMatchObject({ datePublished: post.date, dateModified: edited.updated });
    expect(blogSitemap([edited], site)[0]?.lastModified).toBe(edited.updated);
  });

  it("provides site defaults for legacy adapters without weakening postSchema", () => {
    const legacy: SeoPost = { title: post.title, description: post.description, date: post.date };
    const defaults: SiteConfig = { ...site, postUrl: () => "https://www.example.com/legacy/" };
    expect(postMetadata(legacy, defaults)).toMatchObject({
      authors: [{ name: "Eric Grill", url: "https://www.example.com/about" }],
      openGraph: { images: [{ url: "https://www.example.com/images/default.webp", alt: site.name }] },
    });
    expect(postJsonLd(legacy, defaults)["@graph"][0]).toMatchObject({
      author: { "@type": "Person", name: "Eric Grill", url: "https://www.example.com/about" },
      image: "https://www.example.com/images/default.webp",
    });
    expect(postSchema.safeParse(legacy).success).toBe(false);
  });

  it("does not attach the default author's profile to a guest writer", () => {
    expect(postMetadata({ ...post, author: "Guest Writer" }, site).authors).toEqual([{ name: "Guest Writer" }]);
    expect(postJsonLd({ ...post, author: "Guest Writer" }, site)["@graph"][0]).toMatchObject({
      author: { "@type": "Person", name: "Guest Writer" },
    });
  });

  it("accepts a string default author", () => {
    expect(postMetadata(post, { ...site, defaultAuthor: "Editor" }).authors).toEqual([{ name: post.author }]);
    const { author: _, ...withoutAuthor } = post;
    expect(postMetadata(withoutAuthor, { ...site, defaultAuthor: "Editor", postUrl: () => site.domain }).authors)
      .toEqual([{ name: "Editor" }]);
  });

  it.each(["images/cover.webp", "/images/cover.webp", "https://cdn.example.com/images/cover.webp?size=large"])(
    "resolves image %s consistently", (image) => {
      const expected = new URL(image, `${site.domain}/`).href;
      expect(postMetadata({ ...post, image }, site).openGraph).toMatchObject({ images: [{ url: expected, alt: post.imageAlt }] });
      expect(postJsonLd({ ...post, image }, site)["@graph"][0]).toMatchObject({ image: expected });
    },
  );

  it.each(["javascript:alert(1)", "//evil.example/image", "", " /image.webp", "\\image.webp"])(
    "rejects invalid image %s", (image) => {
      expect(() => postMetadata({ ...post, image }, site)).toThrow();
      expect(() => postJsonLd({ ...post, image }, site)).toThrow();
    },
  );
});

describe("URL contract", () => {
  it.each([
    "https://www.ericgrill.com/blog/claude-code-intro",
    "https://example.com/articles/Mixed-Case/",
    "https://example.com/sr/blog/%C4%8Dlanak?edition=sr&view=full",
    "https://example.com",
  ])("preserves %s byte-for-byte on every surface", (url) => {
    const custom = { ...site, postUrl: () => url };
    expect(postMetadata(post, custom).alternates?.canonical).toBe(url);
    expect(postMetadata(post, custom).openGraph).toMatchObject({ url });
    const [article, crumbs] = postJsonLd(post, custom)["@graph"];
    expect(article).toMatchObject({ url, mainEntityOfPage: { "@id": url } });
    expect(crumbs).toMatchObject({ itemListElement: [{ item: site.domain }, { item: url }] });
    expect(blogSitemap([post], custom)[0]?.url).toBe(url);
  });

  it("uses an explicit canonical everywhere without calling the URL builder", () => {
    const canonical = "https://original.example/Archive/Post/";
    const canonicalPost = { ...post, canonical };
    const custom = { ...site, postUrl: () => { throw new Error("unused"); } };
    expect(postMetadata(canonicalPost, custom).alternates?.canonical).toBe(canonical);
    expect(postJsonLd(canonicalPost, custom)["@graph"][0]).toMatchObject({ url: canonical });
    expect(blogSitemap([canonicalPost], custom)[0]?.url).toBe(canonical);
  });

  it.each(["/blog/post", "//example.com/post", "javascript:alert(1)", "https://example.com/a b", "https://example.com/post\n", "https://user:password@example.com/post"])(
    "rejects invalid URL %s instead of silently changing it", (url) => {
      const custom = { ...site, postUrl: () => url };
      expect(() => postMetadata(post, custom)).toThrow();
      expect(() => postJsonLd(post, custom)).toThrow();
      expect(() => blogSitemap([post], custom)).toThrow();
    },
  );
});

describe("postJsonLd", () => {
  it("returns schema-dts typed BlogPosting and BreadcrumbList nodes", () => {
    expect(graph["@context"]).toBe("https://schema.org");
    expect(article).toMatchObject({
      "@type": "BlogPosting", headline: post.title, description: post.description,
      datePublished: post.date, dateModified: post.date, keywords: post.tags,
      publisher: {
        "@type": "Organization", name: site.name, url: site.domain,
        logo: { "@type": "ImageObject", url: "https://www.example.com/logo.png" },
      },
    });
    expect(breadcrumb).toEqual({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: site.name, item: site.domain },
        { "@type": "ListItem", position: 2, name: post.title, item: site.postUrl(post) },
      ],
    });
    expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
  });

  it("uses site-owned localized ancestors and appends the current post", () => {
    const custom = { ...site, breadcrumbs: (p: typeof post) => [
      { name: "Početna", url: "https://www.example.com/sr/" },
      { name: p.tags[0]!, url: "https://www.example.com/sr/articles/" },
    ] };
    expect(postJsonLd(post, custom)["@graph"][1]).toMatchObject({ itemListElement: [
      { position: 1, name: "Početna", item: "https://www.example.com/sr/" },
      { position: 2, name: "aircraft", item: "https://www.example.com/sr/articles/" },
      { position: 3, name: post.title, item: site.postUrl(post) },
    ] });
  });

  it("retains an existing Person publisher", () => {
    const publisher = { "@type": "Person", name: "Eric Grill", url: "https://www.ericgrill.com" } as const;
    expect(postJsonLd(post, { ...site, publisher })["@graph"][0]).toMatchObject({ publisher });
  });
});

describe("blogSitemap and robotsConfig", () => {
  it("uses publication dates by default and excludes drafts before resolving URLs", () => {
    expect(sitemap).toEqual([{ url: site.postUrl(post), lastModified: post.date }]);
    const draft = { ...post, draft: true };
    expect(blogSitemap([draft], { ...site, postUrl: () => { throw new Error("draft is private"); } })).toEqual([]);
    expect(blogSitemap([], site)).toEqual([]);
    expect(postMetadata(draft, site).robots).toEqual({ index: false, follow: false });
  });

  it("points to the built-in sitemap with no assumed private routes", () => {
    expect(robots).toEqual({ rules: { userAgent: "*", allow: "/" }, sitemap: "https://www.example.com/sitemap.xml" });
    expect(robotsConfig({ domain: `${site.domain}/` })).toEqual(robots);
  });

  it.each(["example.com", "https://example.com/blog", "https://example.com?preview=1", "https://example.com/#preview"])(
    "rejects ambiguous site domain %s", (domain) => expect(() => robotsConfig({ domain })).toThrow(),
  );

  it("does not mutate caller-owned posts or config", () => {
    const frozen = Object.freeze({ ...post, tags: Object.freeze([...post.tags]) });
    const config: SiteConfig<typeof frozen> = Object.freeze({ ...site, postUrl: () => site.postUrl(post) });
    postMetadata(frozen, config);
    postJsonLd(frozen, config);
    blogSitemap(Object.freeze([frozen]), config);
    robotsConfig(config);
    expect(frozen.tags).toEqual(post.tags);
  });
});

import type { Metadata, MetadataRoute } from "next";
import type { BlogPosting, BreadcrumbList, Graph, Organization, Person } from "schema-dts";
import type { Post } from "./schema.js";

/** Validated post fields plus optional defaults for adapters of legacy content. */
export type SeoPost = Pick<Post, "title" | "description" | "date">
  & Partial<Pick<Post, "updated" | "author" | "image" | "imageAlt" | "canonical" | "draft">>
  & { tags?: readonly string[] };

export interface Author {
  name: string;
  url?: string;
}

export interface Breadcrumb {
  name: string;
  url: string;
}

export interface SiteConfig<T extends SeoPost = SeoPost> {
  /** Absolute HTTP(S) origin, including the site's existing www convention. */
  domain: string;
  name: string;
  defaultAuthor: string | Author;
  defaultOgImage: string;
  logo: string;
  /** Return the exact absolute live URL, preserving case, encoding and trailing slash. */
  postUrl: (post: T) => string;
  /** Ancestors only; the helper appends the current post. Defaults to the site home. */
  breadcrumbs?: (post: T) => readonly Breadcrumb[];
  /** Preserve an existing Person publisher or a richer Organization when needed. */
  publisher?: Person | Organization;
}

export type PostJsonLd = Graph & { "@graph": [BlogPosting, BreadcrumbList] };

function absoluteUrl(value: string): string {
  if (value !== value.trim() || !/^https?:\/\/[^\s\\]+$/.test(value)) {
    throw new Error("Expected an absolute HTTP(S) URL");
  }
  const url = new URL(value);
  if (url.username || url.password) throw new Error("SEO URLs must not contain credentials");
  // Validate without serializing: URL.toString() can change a live canonical URL.
  return value;
}

function siteOrigin(domain: string): string {
  const url = new URL(absoluteUrl(domain));
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error("site.domain must be an HTTP(S) origin without a path, query or fragment");
  }
  return domain.endsWith("/") ? domain.slice(0, -1) : domain;
}

function assetUrl(value: string, domain: string): string {
  if (/^https?:\/\//.test(value)) return absoluteUrl(value);
  if (!value.trim() || value !== value.trim() || /^[a-z][a-z\d+.-]*:/i.test(value)
    || value.startsWith("//") || /[\u0000-\u001f\\]/.test(value)) {
    throw new Error("Images must be a path or an absolute HTTP(S) URL");
  }
  return new URL(value, `${siteOrigin(domain)}/`).href;
}

function canonicalUrl<T extends SeoPost>(post: T, site: SiteConfig<T>): string {
  return absoluteUrl(post.canonical ?? site.postUrl(post));
}

function postAuthor<T extends SeoPost>(post: T, site: SiteConfig<T>): Author {
  const fallback = typeof site.defaultAuthor === "string"
    ? { name: site.defaultAuthor }
    : site.defaultAuthor;
  const author = post.author && post.author !== fallback.name ? { name: post.author } : fallback;
  return { name: author.name, ...(author.url ? { url: absoluteUrl(author.url) } : {}) };
}

/** Return from a Server Component's generateMetadata (Next.js 15 or 16). */
export function postMetadata<T extends SeoPost>(post: T, site: SiteConfig<T>): Metadata {
  const url = canonicalUrl(post, site);
  const image = {
    url: assetUrl(post.image ?? site.defaultOgImage, site.domain),
    alt: post.image ? post.imageAlt ?? post.title : site.name,
  };
  const author = postAuthor(post, site);
  return {
    title: post.title,
    description: post.description,
    authors: [author],
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      title: post.title,
      description: post.description,
      url,
      siteName: site.name,
      images: [image],
      publishedTime: post.date,
      modifiedTime: post.updated ?? post.date,
      authors: [author.name],
      ...(post.tags ? { tags: [...post.tags] } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description: post.description,
      images: [image],
    },
    ...(post.draft ? { robots: { index: false, follow: false } } : {}),
  };
}

/** One serializable graph containing a BlogPosting and its BreadcrumbList. */
export function postJsonLd<T extends SeoPost>(post: T, site: SiteConfig<T>): PostJsonLd {
  const url = canonicalUrl(post, site);
  const origin = siteOrigin(site.domain);
  const author = postAuthor(post, site);
  const ancestors = site.breadcrumbs?.(post) ?? [{ name: site.name, url: origin }];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        headline: post.title,
        description: post.description,
        url,
        mainEntityOfPage: { "@type": "WebPage", "@id": url },
        image: assetUrl(post.image ?? site.defaultOgImage, site.domain),
        datePublished: post.date,
        dateModified: post.updated ?? post.date,
        author: { "@type": "Person", ...author },
        publisher: site.publisher ?? {
          "@type": "Organization",
          name: site.name,
          url: origin,
          logo: { "@type": "ImageObject", url: assetUrl(site.logo, site.domain) },
        },
        ...(post.tags ? { keywords: [...post.tags] } : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [...ancestors, { name: post.title, url }].map((item, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: item.name,
          item: absoluteUrl(item.url),
        })),
      },
    ],
  };
}

/** Blog entries only. Append the site's static pages and their recorded edit dates. */
export function blogSitemap<T extends SeoPost>(posts: readonly T[], site: SiteConfig<T>): MetadataRoute.Sitemap {
  return posts.filter((post) => !post.draft).map((post) => ({
    url: canonicalUrl(post, site),
    lastModified: post.updated ?? post.date,
  }));
}

/** Public crawl default. Sites retain their own private-route exclusions. */
export function robotsConfig(site: Pick<SiteConfig, "domain">): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${siteOrigin(site.domain)}/sitemap.xml`,
  };
}

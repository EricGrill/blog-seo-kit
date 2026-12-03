import { postSchema } from "../dist/schema.js";
import { postJsonLd } from "../dist/next.js";

// Synthetic, public sample. Run after npm run build and paste its output into
// https://validator.schema.org/ (Code Snippet), or render it as JSON-LD in a page.
export const post = {
  ...postSchema.parse({
    title: "A practical guide to caring for aircraft",
    description: "Learn how to care for your aircraft with practical cleaning steps, a simple maintenance schedule, and advice for protecting its finish.",
    date: "2026-11-20",
    updated: "2026-12-02",
    author: "Example Author",
    tags: ["aircraft", "maintenance"],
    image: "/images/aircraft.webp",
    imageAlt: "A clean aircraft parked outside its hangar",
  }),
  slug: "aircraft-care",
};
export const site = {
  domain: "https://example.com",
  name: "Aircraft Journal",
  defaultAuthor: { name: "Example Author", url: "https://example.com/about" },
  defaultOgImage: "/images/default.webp",
  logo: "/logo.png",
  postUrl: (post) => `https://example.com/articles/${post.slug}`,
  breadcrumbs: () => [
    { name: "Home", url: "https://example.com" },
    { name: "Articles", url: "https://example.com/articles" },
  ],
};
console.log(JSON.stringify(postJsonLd(post, site), null, 2));

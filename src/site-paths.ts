import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

/** A URL path prefix served from a content directory, e.g. `/blog/` → `content/posts`. */
export interface ContentRoute { prefix: string; dir: string }

export interface SiteOptions {
  /** Repository root (the checkout of the commit under test). */
  root: string;
  /** Links to this origin are internal, e.g. `https://stencilwash.com`. */
  siteUrl?: string;
  routes?: readonly ContentRoute[];
  /** Static files served from `/`. Defaults to `public`. */
  publicDir?: string;
  /**
   * Names of images a route handler generates for each post, served at `<post URL>/<name>`
   * (e.g. `share-image` for `/blog/my-post/share-image`). Such an image resolves only when
   * its post exists under a declared content route.
   */
  generatedImages?: readonly string[];
}

export type Target =
  | { type: "skip" }
  | { type: "external"; url: string }
  | { type: "relative"; path: string }
  | { type: "root"; path: string };

const POST_EXTENSIONS = [".md", ".mdx"];

function decode(path: string): string {
  try { return decodeURI(path); } catch { return path; }
}

/** Classify a link target: same-page/non-HTTP links are skipped; the site's own origin is internal. */
export function classify(url: string, siteUrl?: string): Target {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("#")) return { type: "skip" };
  const site = siteUrl ? new URL(siteUrl) : undefined;
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
    let parsed: URL;
    try { parsed = new URL(trimmed.startsWith("//") ? `https:${trimmed}` : trimmed); } catch { return { type: "external", url: trimmed }; }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { type: "skip" }; // mailto:, tel:, data:
    if (site && parsed.host.replace(/^www\./, "") === site.host.replace(/^www\./, "")) {
      return { type: "root", path: decode(parsed.pathname) };
    }
    return { type: "external", url: trimmed };
  }
  const path = decode(trimmed.replace(/[?#].*$/, ""));
  if (!path) return { type: "skip" }; // "?query" only
  return path.startsWith("/") ? { type: "root", path } : { type: "relative", path };
}

const isFile = (path: string) => { try { return statSync(path).isFile(); } catch { return false; } };
const exists = (path: string) => existsSync(path);
const inside = (root: string, path: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

/**
 * Static routes from a Next.js `app` or `pages` directory: route groups `(x)`, parallel slots `@x` and
 * private `_x` folders are handled as Next.js does. Dynamic segments (`[slug]`) never match: a dynamic
 * route proves nothing about one URL, so content routes must be declared with `--route`.
 */
export function nextRoutes(root: string): Set<string> {
  const routes = new Set<string>();
  const add = (segments: string[]) => routes.add(`/${segments.join("/")}`.replace(/\/+$/, "") || "/");
  const walkApp = (dir: string, segments: string[]) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isFile()) {
        const name = entry.name;
        if (/^(page|route)\.(tsx?|jsx?|mdx?)$/.test(name)) add(segments);
        else if (segments.length === 0 && /^sitemap\.(ts|js|xml)$/.test(name)) add(["sitemap.xml"]);
        else if (segments.length === 0 && /^robots\.(ts|js|txt)$/.test(name)) add(["robots.txt"]);
        else if (segments.length === 0 && /^manifest\.(ts|js|json|webmanifest)$/.test(name)) add([name.startsWith("manifest.json") ? "manifest.json" : "manifest.webmanifest"]);
      } else if (entry.isDirectory()) {
        const name = entry.name;
        if (name.startsWith("_") || name.startsWith("[") || name === "node_modules") continue;
        if (name.startsWith("(") && name.endsWith(")")) walkApp(join(dir, name), segments);
        else if (name.startsWith("@")) walkApp(join(dir, name), segments);
        else walkApp(join(dir, name), [...segments, name]);
      }
    }
  };
  const walkPages = (dir: string, segments: string[]) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const name = entry.name;
      if (name.startsWith("_") || name.startsWith("[") || (segments.length === 0 && name === "api")) continue;
      if (entry.isDirectory()) walkPages(join(dir, name), [...segments, name]);
      else if (/\.(tsx?|jsx?|mdx?)$/.test(name)) {
        const base = name.replace(/\.[^.]+$/, "");
        add(base === "index" ? segments : [...segments, base]);
      }
    }
  };
  for (const base of ["app", "src/app"]) walkApp(join(root, base), []);
  for (const base of ["pages", "src/pages"]) walkPages(join(root, base), []);
  return routes;
}

export class SiteResolver {
  readonly root: string;
  private readonly publicDir: string;
  private readonly routes: readonly ContentRoute[];
  private readonly generatedImages: readonly string[];
  private appRoutes?: Set<string>;

  constructor(private readonly options: SiteOptions) {
    this.root = resolve(options.root);
    this.publicDir = resolve(this.root, options.publicDir ?? "public");
    this.routes = (options.routes ?? []).map((route) => ({
      prefix: `/${route.prefix.replace(/^\/+|\/+$/g, "")}/`.replace(/^\/\/$/, "/"),
      dir: resolve(this.root, route.dir),
    }));
    this.generatedImages = (options.generatedImages ?? []).map((name) => name.replace(/^\/+|\/+$/g, "")).filter(Boolean);
  }

  classify(url: string): Target { return classify(url, this.options.siteUrl); }

  /** Resolve an internal page link. Returns undefined when it resolves, otherwise why it does not. */
  checkLink(target: Target, postFile: string): string | undefined {
    if (target.type === "relative") {
      const base = resolve(dirname(postFile), target.path);
      if (!inside(this.root, base)) return `points outside the repository`;
      const candidates = [base, ...POST_EXTENSIONS.map((ext) => base.replace(/\/$/, "") + ext)];
      return candidates.some(exists) ? undefined : `no file at ${this.show(base)}`;
    }
    if (target.type !== "root") return undefined;
    const path = target.path.replace(/\/+$/, "") || "/";
    for (const route of this.routes) {
      if (!(path + "/").startsWith(route.prefix) || path + "/" === route.prefix) continue;
      const slug = path.slice(route.prefix.length);
      const candidates = POST_EXTENSIONS.flatMap((ext) => [join(route.dir, slug + ext), join(route.dir, slug, "index" + ext)]);
      if (candidates.some(isFile)) return undefined;
      return `no post ${this.show(join(route.dir, slug))}.md or .mdx for route ${route.prefix}`;
    }
    const file = resolve(this.publicDir, "." + path);
    if (inside(this.publicDir, file) && (isFile(file) || isFile(join(file, "index.html")) || isFile(file + ".html"))) return undefined;
    this.appRoutes ??= nextRoutes(this.root);
    if (this.appRoutes.has(path)) return undefined;
    return "no matching content route, Next.js page, or file in the public directory";
  }

  /** Resolve a local image. Returns undefined when the file exists in the repository. */
  checkImage(target: Target, postFile: string): string | undefined {
    if (target.type === "relative") {
      const file = resolve(dirname(postFile), target.path);
      if (!inside(this.root, file)) return "points outside the repository";
      return isFile(file) ? undefined : `image file ${this.show(file)} is not in the repository`;
    }
    if (target.type !== "root") return undefined;
    // A generated post image has no file: it exists exactly when its post does.
    const path = target.path.replace(/\/+$/, "");
    for (const route of this.routes) {
      for (const name of this.generatedImages) {
        if (!path.startsWith(route.prefix) || !path.endsWith(`/${name}`)) continue;
        const slug = path.slice(route.prefix.length, -(name.length + 1));
        if (!slug) continue;
        const candidates = POST_EXTENSIONS.flatMap((ext) => [join(route.dir, slug + ext), join(route.dir, slug, "index" + ext)]);
        if (candidates.some(isFile)) return undefined;
        return `no post ${this.show(join(route.dir, slug))}.md or .mdx for generated image ${name}`;
      }
    }
    const file = resolve(this.publicDir, "." + target.path);
    if (!inside(this.publicDir, file)) return "points outside the public directory";
    return isFile(file) ? undefined : `image file ${this.show(file)} is not in the repository`;
  }

  show(path: string): string {
    return path.startsWith(this.root + sep) ? path.slice(this.root.length + 1) : path;
  }
}

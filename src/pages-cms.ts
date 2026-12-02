import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { parseDocument } from "yaml";

/** One field entry of a Pages CMS `fields:` list. */
export type PagesField = Record<string, unknown> & { name: string };

export interface PagesIssue {
  severity: "error" | "warning";
  /** Posts collection (or list file) name in `.pages.yml`. */
  collection: string;
  /** SEO field name, or `content` for config-level problems. */
  field: string;
  reason: string;
}

export interface PagesCheckReport {
  valid: boolean;
  /** Names of the collections that were checked. */
  collections: string[];
  issues: PagesIssue[];
}

export interface CheckPagesOptions {
  /** Collection or list-file names to check. Default: every entry that looks like posts. */
  collections?: readonly string[];
}

/** Path to the shipped field block, `pages-cms/post-fields.yml`. */
export const postFieldsPath = new URL("../pages-cms/post-fields.yml", import.meta.url);

type Raw = Record<string, unknown>;
const isObj = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseYaml(text: string): unknown {
  const document = parseDocument(text, { version: "1.2", uniqueKeys: true });
  if (document.errors.length) throw new Error(document.errors.map((error) => error.message).join("; "));
  return document.toJS({ maxAliasCount: 100 });
}

let cachedBlock: PagesField[] | undefined;

/** The shared SEO field block, in order. Returns a fresh copy each call. */
export function postFields(): PagesField[] {
  if (!cachedBlock) {
    const parsed = parseYaml(readFileSync(postFieldsPath, "utf8"));
    if (!Array.isArray(parsed) || !parsed.every((f) => isObj(f) && typeof f.name === "string")) {
      throw new Error("pages-cms/post-fields.yml must be a list of fields with names");
    }
    cachedBlock = parsed as PagesField[];
  }
  return structuredClone(cachedBlock);
}

/** Legacy names seen in the fleet audit. Reported as renames when the shared name is absent. */
const LEGACY_NAMES: Record<string, readonly string[]> = {
  title: ["headline"],
  description: ["excerpt", "summary", "metaDescription", "seoDescription", "subtitle"],
  date: ["publishedAt", "pubDate", "publishDate", "published", "firstPublishedAt", "datePublished"],
  updated: ["updatedAt", "lastUpdated", "lastModified", "modifiedAt", "dateModified"],
  author: ["authorName", "byline"],
  tags: ["topics", "keywords"],
  image: ["heroImage", "featuredImage", "coverImage", "cover", "thumbnail", "ogImage"],
  imageAlt: ["heroImageAlt", "featuredImageAlt", "coverImageAlt", "coverAlt", "alt"],
  canonical: ["canonicalUrl", "canonicalURL"],
  draft: ["isDraft"],
};

/** Case-, dash- and underscore-insensitive key: `image_alt`, `ImageAlt` → `imagealt`. */
const loose = (name: string) => name.toLowerCase().replace(/[-_\s]/g, "");

/** Keys a site may add per field: its own media folder for `image`. */
const SITE_OPTIONS: Record<string, readonly string[]> = { image: ["media", "path"] };
/** Differences in these keys are wording drift (warnings), not contract drift. */
const WORDING = new Set(["label", "description"]);

const POSTS_HINT = /post|blog|journal|article|news/i;

/** Pages CMS entries that hold posts: collections and `list: true` files, groups flattened. */
function postEntries(items: unknown): Raw[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): Raw[] => {
    if (!isObj(item)) return [];
    if (item.type === "group") return postEntries(item.items);
    if (item.type === "collection" || (item.type === "file" && item.list === true)) return [item];
    return [];
  });
}

function withoutSiteOptions(field: Raw, name: string): Raw {
  const allowed = SITE_OPTIONS[name];
  if (!allowed || !isObj(field.options)) return field;
  const options = Object.fromEntries(Object.entries(field.options).filter(([key]) => !allowed.includes(key)));
  const copy: Raw = { ...field, options };
  if (Object.keys(options).length === 0) delete copy.options;
  return copy;
}

function compareField(expected: PagesField, actual: Raw): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const site = withoutSiteOptions(actual, expected.name);
  const keys = new Set([...Object.keys(expected), ...Object.keys(site)]);
  for (const key of [...keys].sort()) {
    if (key === "name" || isDeepStrictEqual(expected[key], site[key])) continue;
    const message = `${key} is ${JSON.stringify(site[key]) ?? "missing"}; the block has ${JSON.stringify(expected[key]) ?? "none"}`;
    (WORDING.has(key) ? warnings : errors).push(message);
  }
  return { errors, warnings };
}

function checkEntry(entry: Raw, block: readonly PagesField[], issues: PagesIssue[]): void {
  const collection = String(entry.name ?? "(unnamed)");
  const push = (severity: PagesIssue["severity"], field: string, reason: string) =>
    issues.push({ severity, collection, field, reason });

  const fields = Array.isArray(entry.fields) ? entry.fields.filter(isObj) : [];
  if (fields.length === 0) {
    push("error", "content", "Has no fields; paste pages-cms/post-fields.yml under fields:");
    return;
  }
  const byName = new Map<string, Raw>();
  for (const field of fields) if (typeof field.name === "string") byName.set(field.name, field);

  const present: string[] = [];
  for (const expected of block) {
    const actual = byName.get(expected.name);
    if (!actual) {
      const candidates = [...byName.keys()].filter((name) =>
        name !== expected.name
        && (loose(name) === loose(expected.name)
          || (LEGACY_NAMES[expected.name] ?? []).some((legacy) => loose(legacy) === loose(name))));
      if (candidates.length) {
        push("error", expected.name, `Renamed: ${candidates.map((name) => `"${name}"`).join(", ")} must be named "${expected.name}"`);
      } else {
        push("error", expected.name, "Missing");
      }
      continue;
    }
    present.push(expected.name);
    const { errors, warnings } = compareField(expected, actual);
    for (const reason of errors) push("error", expected.name, `Differs from the block: ${reason}`);
    for (const reason of warnings) push("warning", expected.name, `Wording differs from the block: ${reason}`);
  }

  // SEO fields come first, in block order, so skeletons match on every site.
  const leading = fields.slice(0, present.length).map((field) => field.name);
  if (!isDeepStrictEqual(leading, present)) {
    const expectedOrder = block.map((field) => field.name).join(", ");
    push("error", "fields", `SEO fields must be the first fields, in this order: ${expectedOrder}. Site fields go below them`);
  }
}

/** Check a `.pages.yml` document (as text) against the shared SEO field block. */
export function checkPagesConfigText(text: string, options: CheckPagesOptions = {}): PagesCheckReport {
  const issues: PagesIssue[] = [];
  const fail = (reason: string): PagesCheckReport => ({
    valid: false,
    collections: [],
    issues: [{ severity: "error", collection: ".pages.yml", field: "content", reason }],
  });

  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (error) {
    return fail(`Invalid YAML: ${(error as Error).message}`);
  }
  const entries = postEntries(isObj(doc) ? doc.content : undefined);
  if (entries.length === 0) return fail("No collection or list: true file under content");

  let chosen: Raw[];
  if (options.collections?.length) {
    chosen = [];
    for (const name of options.collections) {
      const entry = entries.find((candidate) => candidate.name === name);
      if (entry) chosen.push(entry);
      else {
        const available = entries.map((candidate) => String(candidate.name)).join(", ");
        issues.push({ severity: "error", collection: name, field: "content", reason: `No collection or list file with this name (found: ${available})` });
      }
    }
  } else {
    chosen = entries.filter((entry) => POSTS_HINT.test(`${entry.name ?? ""} ${entry.label ?? ""}`));
    if (chosen.length === 0) chosen = entries.slice(0, 1);
  }

  const block = postFields();
  for (const entry of chosen) checkEntry(entry, block, issues);
  return {
    valid: !issues.some((issue) => issue.severity === "error"),
    collections: chosen.map((entry) => String(entry.name ?? "(unnamed)")),
    issues,
  };
}

/** Read and check a site's `.pages.yml`. A read failure is reported as an error. */
export async function checkPagesConfig(path: string, options: CheckPagesOptions = {}): Promise<PagesCheckReport> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    return {
      valid: false,
      collections: [],
      issues: [{ severity: "error", collection: ".pages.yml", field: "content", reason: `Cannot read ${path}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}` }],
    };
  }
  return checkPagesConfigText(text, options);
}

export function formatPagesIssue(file: string, issue: PagesIssue): string {
  return `${file}: ${issue.severity}: ${issue.collection}.${issue.field}: ${issue.reason}`;
}

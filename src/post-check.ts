import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import type { z } from "zod";
import { extractReferences, frontmatterLine } from "./markdown.js";
import type { Post } from "./schema.js";
import { SiteResolver, type ContentRoute } from "./site-paths.js";
import { cacheDir, installBaseStyles, installLychee, installValeKit, runTool, ToolError } from "./tools.js";
import { validatePosts } from "./validate-posts.js";

export type CheckName = "frontmatter" | "links" | "prose" | "images";
export interface Finding {
  check: CheckName;
  severity: "error" | "warning";
  /** Path relative to the repository root. */
  file: string;
  line: number;
  message: string;
}
export interface CheckOutcome { check: CheckName; status: "ran" | "skipped" | "failed"; detail?: string }
export interface PostCheckReport {
  ok: boolean;
  /** Commit that was checked (the checked-out HEAD) and the base it was compared with. */
  head: string;
  base: string;
  mergeBase: string;
  files: string[];
  checks: CheckOutcome[];
  findings: Finding[];
  errors: number;
  warnings: number;
  /** True when a tool could not run; the result is then not trustworthy as a pass. */
  toolFailure: boolean;
}

export interface PostCheckOptions {
  /** Base ref of the change, e.g. `origin/main` or Local CI's `$LCI_BASE`. */
  base: string;
  /** Head ref; must be the checked-out commit. Defaults to `HEAD`. */
  head?: string;
  /** Repository root. Defaults to the current directory's repository. */
  cwd?: string;
  /** Post paths (directories or files) relative to the root. */
  posts: readonly string[];
  /** `auto` (default) runs Vale only when the site has `.vale.ini`. */
  vale?: "auto" | "on" | "off";
  /** Vale error-level alerts fail the check (blog-vale-kit's `fail_on_error`). Default false. */
  valeFailOnError?: boolean;
  /** Use a local blog-vale-kit checkout instead of the pinned commit. */
  valeKit?: string;
  /** `on` (default) also checks external links with lychee; `internal` only resolves site links. */
  links?: "on" | "internal" | "off";
  /** Regexes; matching links are not checked (passed to lychee as `--exclude`). */
  exclude?: readonly string[];
  siteUrl?: string;
  routes?: readonly ContentRoute[];
  publicDir?: string;
  /** Images a route handler generates per post at `<post URL>/<name>`; see `SiteOptions.generatedImages`. */
  generatedImages?: readonly string[];
  /** Tool and `.lycheecache` directory. See `cacheDir`. */
  cacheDir?: string;
  /** Site schema refinements, as for `validatePosts`. */
  schema?: z.ZodType<Post>;
}

export class UsageError extends Error {}

function git(root: string, args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new ToolError(`git: ${result.error.message}`);
  if (result.status !== 0) throw new UsageError(`git ${args.join(" ")}: ${result.stderr.trim()}`);
  return result.stdout;
}

const isPost = (path: string) => /\.mdx?$/i.test(path) || basename(path) === "articles.json";

/** Posts added, copied, modified, renamed or retyped between the merge base of `base` and `head`. */
export function changedPosts(root: string, base: string, head: string, posts: readonly string[]): string[] {
  const output = git(root, ["diff", "--name-only", "-z", "--no-renames", "--diff-filter=ACMRT", `${base}...${head}`, "--", ...posts]);
  return output.split("\0").filter((path) => path && isPost(path)).sort();
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * lychee patterns for the site's own origin (with and without `www.`, http or https). Those links
 * are already resolved against the checkout; fetching them would warn about sibling posts that
 * are not deployed yet.
 */
export function siteOriginExcludes(siteUrl?: string): string[] {
  if (!siteUrl) return [];
  const host = new URL(siteUrl).host.replace(/^www\./, "");
  return [`(?i)^https?://(www\\.)?${escapeRegExp(host)}([/?#]|$)`];
}

export async function postCheck(options: PostCheckOptions): Promise<PostCheckReport> {
  const root = git(resolve(options.cwd ?? "."), ["rev-parse", "--show-toplevel"]).trim();
  const head = git(root, ["rev-parse", "--verify", `${options.head ?? "HEAD"}^{commit}`]).trim();
  const checkedOut = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).trim();
  if (head !== checkedOut) {
    throw new UsageError(`--head ${options.head} is ${head.slice(0, 12)} but HEAD is ${checkedOut.slice(0, 12)}; check out the exact commit under test first`);
  }
  if (!options.posts.length) throw new UsageError("at least one --posts path is required");
  // A mistyped or cwd-relative path would match no changes and pass vacuously.
  for (const path of options.posts) {
    if (!existsSync(resolve(root, path))) throw new UsageError(`--posts ${path}: ${resolve(root, path)} does not exist (paths are relative to the repository root ${root})`);
  }
  const baseSha = git(root, ["rev-parse", "--verify", `${options.base}^{commit}`]).trim();
  const mergeBase = git(root, ["merge-base", baseSha, head]).trim();
  const files = changedPosts(root, baseSha, head, options.posts);
  const site = new SiteResolver({ root, siteUrl: options.siteUrl, routes: options.routes, publicDir: options.publicDir, generatedImages: options.generatedImages });
  const findings: Finding[] = [];
  const checks: CheckOutcome[] = [];
  let toolFailure = false;
  const add = (finding: Finding) => findings.push(finding);
  const cache = cacheDir(options.cacheDir);
  const markdownFiles = files.filter((file) => /\.mdx?$/i.test(file));
  const sources = new Map<string, string>();
  for (const file of files) sources.set(file, await readFile(join(root, file), "utf8"));

  // 1. Frontmatter: the shared schema, with each field's line.
  for (const file of files) {
    const report = await validatePosts(join(root, file), { schema: options.schema });
    for (const issue of report.issues) {
      add({ check: "frontmatter", severity: issue.severity, file, line: frontmatterLine(sources.get(file)!, issue.field), message: `${issue.field}: ${issue.reason}` });
    }
  }
  checks.push(files.length ? { check: "frontmatter", status: "ran" } : { check: "frontmatter", status: "skipped", detail: "no changed posts" });

  // 2 + 4. Internal links and images, resolved against the checkout.
  const excludes = (options.exclude ?? []).map((pattern) => new RegExp(pattern));
  const excluded = (url: string) => excludes.some((pattern) => pattern.test(url));
  const linksMode = options.links ?? "on";
  let externalLinks = 0;
  for (const file of markdownFiles) {
    const absolute = join(root, file);
    const source = sources.get(file)!;
    for (const ref of extractReferences(source)) {
      const target = site.classify(ref.url);
      if (ref.kind === "image") {
        // HTML/JSX `alt=""` is the standard way to mark a decorative image, so only a missing
        // attribute fails there. Markdown cannot say "decorative", so `![](...)` must have alt text.
        if (ref.alt === undefined || (!ref.html && !ref.alt.trim())) {
          add({ check: "images", severity: "error", file, line: ref.line, message: `Image ${ref.url} has no alt text` });
        }
        const problem = site.checkImage(target, absolute);
        if (problem) add({ check: "images", severity: "error", file, line: ref.line, message: `Image ${ref.url}: ${problem}` });
        if (target.type === "external") externalLinks++;
        continue;
      }
      if (target.type === "external") { externalLinks++; continue; }
      if (linksMode === "off" || target.type === "skip" || excluded(ref.url)) continue;
      const problem = site.checkLink(target, absolute);
      if (problem) add({ check: "links", severity: "error", file, line: ref.line, message: `Internal link ${ref.url} does not resolve: ${problem}` });
    }
    // The frontmatter cover image must exist too; the schema already requires imageAlt.
    const image = /^["']?image["']?\s*:\s*["']?([^"'\n#]+?)["']?\s*$/m.exec(source.split(/\r?\n---/)[0] ?? "")?.[1];
    if (image) {
      const problem = site.checkImage(site.classify(image), absolute);
      if (problem) add({ check: "images", severity: "error", file, line: frontmatterLine(source, "image"), message: `Cover image ${image}: ${problem}` });
    }
  }
  checks.push(markdownFiles.length ? { check: "images", status: "ran" } : { check: "images", status: "skipped", detail: "no changed Markdown or MDX posts" });

  // 2b. External links: lychee, as warnings, with a persistent cache.
  if (linksMode === "off") checks.push({ check: "links", status: "skipped", detail: "links off" });
  else if (!markdownFiles.length) checks.push({ check: "links", status: "skipped", detail: "no changed Markdown or MDX posts" });
  else if (linksMode === "internal" || !externalLinks) checks.push({ check: "links", status: "ran", detail: linksMode === "internal" ? "internal links only" : "no external links" });
  else {
    try {
      const lychee = await installLychee(cache);
      await mkdir(cache, { recursive: true });
      const args = ["--no-progress", "--format", "json", "--scheme", "https", "--scheme", "http",
        "--cache", "--max-cache-age", "1d", "--cache-exclude-status", "400..", "--max-retries", "2", "--timeout", "20",
        "--root-dir", root, ...[...(options.exclude ?? []), ...siteOriginExcludes(options.siteUrl)].flatMap((pattern) => ["--exclude", pattern]),
        ...markdownFiles.map((file) => join(root, file))];
      // Run in the cache directory so `.lycheecache` persists between runs that share it.
      const result = runTool(lychee, args, cache);
      let json: { error_map?: Record<string, { url: string; status?: { text?: string; details?: string }; span?: { line?: number } }[]>;
        timeout_map?: Record<string, { url: string; span?: { line?: number } }[]> };
      try { json = JSON.parse(result.stdout); } catch { throw new ToolError(`lychee did not return JSON (exit ${result.status}): ${result.stderr.trim().slice(0, 500)}`); }
      for (const [source, items] of Object.entries({ ...json.error_map })) {
        for (const item of items) {
          const file = relative(root, resolve(cache, source));
          add({ check: "links", severity: "warning", file, line: item.span?.line ?? 1, message: `External link ${item.url} failed: ${item.status?.text ?? "error"}` });
        }
      }
      for (const [source, items] of Object.entries({ ...json.timeout_map })) {
        for (const item of items) {
          add({ check: "links", severity: "warning", file: relative(root, resolve(cache, source)), line: item.span?.line ?? 1, message: `External link ${item.url} timed out` });
        }
      }
      checks.push({ check: "links", status: "ran" });
    } catch (cause) {
      if (!(cause instanceof ToolError)) throw cause;
      toolFailure = true;
      checks.push({ check: "links", status: "failed", detail: cause.message });
    }
  }

  // 3. Prose: Vale with the site's .vale.ini and blog-vale-kit's Base rules.
  const valeMode = options.vale ?? "auto";
  const valeIni = join(root, ".vale.ini");
  if (valeMode === "off") checks.push({ check: "prose", status: "skipped", detail: "Vale off" });
  else if (!existsSync(valeIni)) {
    if (valeMode === "on") {
      add({ check: "prose", severity: "error", file: ".vale.ini", line: 1, message: "Vale is on but the site has no .vale.ini" });
      checks.push({ check: "prose", status: "failed", detail: "no .vale.ini" });
    } else checks.push({ check: "prose", status: "skipped", detail: "no .vale.ini" });
  } else if (!markdownFiles.length) checks.push({ check: "prose", status: "skipped", detail: "no changed Markdown or MDX posts" });
  else {
    try {
      const { kit, vale } = await installValeKit(cache, options.valeKit);
      installBaseStyles(kit, root);
      const result = runTool(vale, ["--no-global", "--output=JSON", "--no-exit", "--config", valeIni, ...markdownFiles], root);
      if (result.status !== 0) throw new ToolError(`vale exited ${result.status}: ${(result.stderr || result.stdout).trim().slice(0, 500)}`);
      let alerts: Record<string, { Line?: number; Severity?: string; Check?: string; Message?: string }[]>;
      try { alerts = JSON.parse(result.stdout.trim() || "{}"); } catch { throw new ToolError("Vale did not return JSON"); }
      for (const [path, items] of Object.entries(alerts)) {
        for (const alert of items) {
          const level = String(alert.Severity ?? "suggestion").toLowerCase();
          add({
            check: "prose", severity: level === "error" && options.valeFailOnError ? "error" : "warning",
            file: relative(root, resolve(root, path)), line: alert.Line ?? 1,
            message: `${alert.Check ?? "Vale"} (${level}): ${alert.Message ?? ""}`,
          });
        }
      }
      checks.push({ check: "prose", status: "ran" });
    } catch (cause) {
      if (!(cause instanceof ToolError)) throw cause;
      toolFailure = true;
      checks.push({ check: "prose", status: "failed", detail: cause.message });
    }
  }

  const order: CheckName[] = ["frontmatter", "links", "prose", "images"];
  checks.sort((a, b) => order.indexOf(a.check) - order.indexOf(b.check));
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || order.indexOf(a.check) - order.indexOf(b.check));
  const errors = findings.filter((finding) => finding.severity === "error").length;
  return {
    ok: errors === 0 && !toolFailure, head, base: baseSha, mergeBase, files, checks, findings,
    errors, warnings: findings.length - errors, toolFailure,
  };
}

export function formatFinding(finding: Finding): string {
  return `${finding.file}:${finding.line}: ${finding.severity}: ${finding.check}: ${finding.message.replace(/[\r\n]+/g, " ")}`;
}

/** The plain-text report printed to the CI log. */
export function formatReport(report: PostCheckReport): string {
  const lines = [`blog-seo-kit post-check: ${report.files.length} changed post file(s) at ${report.head} (merge base ${report.mergeBase.slice(0, 12)})`];
  for (const file of report.files) lines.push(`  ${file}`);
  for (const check of report.checks) lines.push(`${check.check}: ${check.status}${check.detail ? ` (${check.detail})` : ""}`);
  for (const finding of report.findings) lines.push(formatFinding(finding));
  const verdict = report.toolFailure ? "ERROR (a check could not run)" : report.ok ? "PASS" : "FAIL";
  lines.push(`Result: ${verdict}: ${report.errors} error(s), ${report.warnings} warning(s).`);
  return lines.join("\n");
}


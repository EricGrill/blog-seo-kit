#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { IndexNowUsageError, runIndexNow, type IndexNowReport } from "./indexnow.js";
import { checkPagesConfig, formatPagesIssue } from "./pages-cms.js";
import { formatReport, postCheck, UsageError } from "./post-check.js";
import { ToolError } from "./tools.js";
import { formatIssue, validatePosts } from "./validate-posts.js";

const usage = [
  "Usage: blog-seo-kit check <postsDir|postFile>",
  "       blog-seo-kit check-pages <path/to/.pages.yml> [--collection <name>]...",
  "       blog-seo-kit post-check --base <ref> --posts <path> [--posts <path>...] [options]",
  "       blog-seo-kit indexnow --host <hostname> --key <key> --key-location <url> --current <sitemap.xml> [--previous <sitemap.xml>]",
  "",
  "indexnow options:",
  "  --host <hostname>       Hostname submitted to IndexNow (required)",
  "  --key <key>             IndexNow key (required)",
  "  --key-location <url>    Public key URL on the same host (required)",
  "  --current <path>        Current local sitemap XML file (required)",
  "  --previous <path>       Previous local sitemap XML file; a missing file submits all current URLs",
  "",
  "indexnow exit codes: 0 success, 1 input or submission failure, 2 usage.",
  "",
  "post-check options:",
  "  --base <ref>            Base of the change (required), e.g. origin/main or \"$LCI_BASE\"",
  "  --head <ref>            Commit under test; must be the checked-out HEAD (default HEAD)",
  "  --posts <path>          Post directory or file, relative to the repository root (repeatable)",
  "  --vale auto|on|off      Prose check; auto runs when .vale.ini exists (default auto)",
  "  --vale-fail-on-error    Vale error-level alerts fail the check (default: report as warnings)",
  "  --vale-kit <dir>        Use this blog-vale-kit checkout instead of the pinned commit",
  "  --links on|internal|off on: internal links + lychee external links (default); internal: no network",
  "  --exclude <regex>       Do not check links matching this regex (repeatable; lychee --exclude)",
  "  --site-url <url>        Links to this origin are internal, e.g. https://stencilwash.com",
  "  --route <prefix>=<dir>  URL prefix served from a post directory, e.g. /blog/=content/posts (repeatable)",
  "  --public-dir <dir>      Static files served from / (default public)",
  "  --generated-image <name> Each post under a --route also serves a generated image at <post URL>/<name>,",
  "                          e.g. share-image; it resolves only when that post exists (repeatable)",
  "  --cache-dir <dir>       Tools and .lycheecache (default $BLOG_SEO_KIT_CACHE or ~/.cache/blog-seo-kit)",
  "  --json <file>           Also write the report as JSON",
  "",
  "post-check exit codes: 0 pass (warnings allowed), 1 errors found, 2 usage, 3 a tool could not run.",
].join("\n");

function usageError(): void {
  console.error(usage);
  process.exitCode = 2;
}

const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
  console.log(usage);
} else if (args[0] === "check") {
  if (args.length !== 2 || !args[1]) usageError();
  else {
    const report = await validatePosts(args[1]);
    for (const issue of report.issues) console.error(formatIssue(issue));
    const errors = report.issues.filter((issue) => issue.severity === "error").length;
    const warnings = report.issues.length - errors;
    console.log(`Checked ${report.postsChecked} posts in ${report.filesChecked} files: ${errors} errors, ${warnings} warnings.`);
    process.exitCode = report.valid ? 0 : 1;
  }
} else if (args[0] === "post-check") {
  await runPostCheck(args.slice(1));
} else if (args[0] === "indexnow") {
  await runIndexNowCommand(args.slice(1));
} else if (args[0] === "check-pages") {
  const rest = args.slice(1);
  const files: string[] = [];
  const collections: string[] = [];
  let ok = true;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--collection") {
      const name = rest[++i];
      if (!name) ok = false;
      else collections.push(name);
    } else if (arg.startsWith("-")) ok = false;
    else files.push(arg);
  }
  if (!ok || files.length !== 1) usageError();
  else {
    const file = files[0]!;
    const report = await checkPagesConfig(file, { collections });
    for (const issue of report.issues) console.error(formatPagesIssue(file, issue));
    const errors = report.issues.filter((issue) => issue.severity === "error").length;
    const warnings = report.issues.length - errors;
    const names = report.collections.length ? report.collections.join(", ") : "no collections";
    console.log(`Checked SEO fields in ${names}: ${errors} errors, ${warnings} warnings.`);
    process.exitCode = report.valid ? 0 : 1;
  }
} else {
  usageError();
}
function logIndexNow(report: IndexNowReport): void {
  report.requests.forEach((request, index) => {
    const status = request.status === undefined ? `request failed: ${request.error}` : `HTTP ${request.status}`;
    const line = `IndexNow request ${index + 1}/${report.requests.length}: ${status}; ${request.count} URL(s) ${request.accepted ? "accepted" : "failed"}.`;
    if (request.accepted) console.log(line);
    else console.error(line);
  });
  console.log(`IndexNow: ${report.currentCount} current URL(s), ${report.previousCount} previous URL(s), ${report.changedCount} changed URL(s), ${report.acceptedCount} accepted URL(s), ${report.failedCount} failed URL(s).`);
}
async function runIndexNowCommand(argv: string[]): Promise<void> {
  try {
    const { values } = parseArgs({
      args: argv, allowPositionals: false, strict: true,
      options: {
        host: { type: "string" }, key: { type: "string" }, "key-location": { type: "string" },
        current: { type: "string" }, previous: { type: "string" },
      },
    });
    for (const name of ["host", "key", "key-location", "current"] as const) {
      if (!values[name]) throw new IndexNowUsageError(`--${name} is required`);
    }
    const report = await runIndexNow({
      host: values.host!, key: values.key!, keyLocation: values["key-location"]!,
      current: values.current!, previous: values.previous,
    });
    logIndexNow(report);
    process.exitCode = report.ok ? 0 : 1;
  } catch (cause) {
    if (cause instanceof IndexNowUsageError || (cause instanceof TypeError && "code" in cause && String(cause.code).startsWith("ERR_PARSE_ARGS"))) {
      console.error(`blog-seo-kit indexnow: ${cause.message}\n\n${usage}`);
      process.exitCode = 2;
    } else {
      console.error(`blog-seo-kit indexnow: ${(cause as Error).message}`);
      process.exitCode = 1;
    }
  }
}
async function runPostCheck(argv: string[]): Promise<void> {
  try {
    const { values } = parseArgs({
      args: argv, allowPositionals: false, strict: true,
      options: {
        base: { type: "string" }, head: { type: "string" }, posts: { type: "string", multiple: true },
        vale: { type: "string" }, "vale-fail-on-error": { type: "boolean" }, "vale-kit": { type: "string" },
        links: { type: "string" }, exclude: { type: "string", multiple: true }, "site-url": { type: "string" },
        route: { type: "string", multiple: true }, "public-dir": { type: "string" }, "cache-dir": { type: "string" },
        "generated-image": { type: "string", multiple: true },
        json: { type: "string" },
      },
    });
    if (!values.base) throw new UsageError("--base is required");
    if (!values.posts?.length) throw new UsageError("--posts is required");
    const choice = <T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined => {
      if (value !== undefined && !allowed.includes(value as T)) throw new UsageError(`--${name} must be one of ${allowed.join(", ")}`);
      return value as T | undefined;
    };
    const routes = (values.route ?? []).map((route) => {
      const at = route.indexOf("=");
      if (at < 1 || at === route.length - 1) throw new UsageError(`--route ${route}: expected <prefix>=<dir>`);
      return { prefix: route.slice(0, at), dir: route.slice(at + 1) };
    });
    for (const pattern of values.exclude ?? []) {
      try { new RegExp(pattern); } catch { throw new UsageError(`--exclude ${pattern}: not a valid regular expression`); }
    }
    for (const name of values["generated-image"] ?? []) {
      if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new UsageError(`--generated-image ${name}: expected one path segment such as share-image`);
    }
    if (values["site-url"] && !/^https?:\/\/[^/\s]+/.test(values["site-url"])) throw new UsageError("--site-url must be an absolute http(s) URL");
    const report = await postCheck({
      base: values.base, head: values.head, posts: values.posts,
      vale: choice("vale", values.vale, ["auto", "on", "off"] as const),
      valeFailOnError: values["vale-fail-on-error"], valeKit: values["vale-kit"],
      links: choice("links", values.links, ["on", "internal", "off"] as const),
      exclude: values.exclude, siteUrl: values["site-url"], routes, publicDir: values["public-dir"],
      generatedImages: values["generated-image"],
      cacheDir: values["cache-dir"],
    });
    console.log(formatReport(report));
    if (values.json) await writeFile(values.json, JSON.stringify(report, null, 2) + "\n");
    process.exitCode = report.toolFailure ? 3 : report.ok ? 0 : 1;
  } catch (cause) {
    if (cause instanceof UsageError || (cause instanceof TypeError && "code" in cause && String(cause.code).startsWith("ERR_PARSE_ARGS"))) {
      console.error(`blog-seo-kit post-check: ${cause.message}\n\n${usage}`);
      process.exitCode = 2;
    } else if (cause instanceof ToolError) {
      console.error(`blog-seo-kit post-check: ${cause.message}`);
      process.exitCode = 3;
    } else throw cause;
  }
}

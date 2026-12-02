import { readFile, readdir, stat } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";
import { parseDocument } from "yaml";
import type { z } from "zod";
import { validatePost, type Post, type PostIssue } from "./schema.js";

export interface FileIssue extends PostIssue { file: string }
export interface ValidationReport {
  valid: boolean;
  filesChecked: number;
  postsChecked: number;
  issues: FileIssue[];
}
export interface ValidatePostsOptions {
  /** Exact paths relative to dir (including subdirectories); never globs. */
  exclude?: readonly string[];
  /** Add site-specific constraints without changing the shared contract. */
  schema?: z.ZodType<Post>;
}

function frontmatter(source: string): unknown {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trimEnd() !== "---") throw new Error("Missing YAML frontmatter opening --- fence");
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---");
  if (end < 0) throw new Error("Missing YAML frontmatter closing --- fence");
  // YAML 1.2 keeps unquoted ISO dates as strings. Never evaluate the MDX body.
  const document = parseDocument(lines.slice(1, end).join("\n"), { version: "1.2", uniqueKeys: true });
  if (document.errors.length) throw new Error(document.errors.map((error) => error.message).join("; "));
  return document.toJS({ maxAliasCount: 100 });
}

/** Recursively validate Markdown/MDX and articles.json, or a single MD/MDX/JSON file. */
export async function validatePosts(dir: string, options: ValidatePostsOptions = {}): Promise<ValidationReport> {
  const report: ValidationReport = { valid: true, filesChecked: 0, postsChecked: 0, issues: [] };
  const root = resolve(dir);
  const excluded = new Set(options.exclude?.map((path) => resolve(root, path)));
  const error = (file: string, field: string, reason: string) => {
    report.issues.push({ file, field, reason, severity: "error" });
  };

  async function check(file: string): Promise<void> {
    report.filesChecked++;
    let entries: unknown[];
    const json = extname(file).toLowerCase() === ".json";
    try {
      const source = await readFile(file, "utf8");
      const value: unknown = json ? JSON.parse(source) : frontmatter(source);
      entries = json && Array.isArray(value) ? value : [value];
      if (!entries.length) error(file, "posts", "Post list is empty");
    } catch (cause) {
      error(file, json ? "json" : "frontmatter", cause instanceof Error ? cause.message : String(cause));
      return;
    }
    for (const [index, entry] of entries.entries()) {
      report.postsChecked++;
      const result = validatePost(entry, options.schema);
      for (const issue of result.issues) {
        report.issues.push({ ...issue, file, field: json ? `[${index}].${issue.field}` : issue.field });
      }
    }
  }

  async function walk(directory: string): Promise<void> {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const path = resolve(directory, entry.name);
      if (entry.name.startsWith(".") || entry.name === "node_modules" || excluded.has(path)) continue;
      // Do not follow symlinks or escape the requested content tree.
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && (/\.mdx?$/i.test(entry.name) || entry.name === "articles.json")) await check(path);
    }
  }

  try {
    const info = await stat(root);
    if (info.isDirectory()) await walk(root);
    else if (info.isFile() && /\.(md|mdx|json)$/i.test(root)) await check(root);
    else error(root, "path", "Expected a directory or a .md, .mdx, or .json file");
  } catch (cause) {
    error(root, "path", cause instanceof Error ? cause.message : String(cause));
  }
  if (!report.filesChecked && !report.issues.length) error(root, "posts", "No posts found");
  report.valid = !report.issues.some((issue) => issue.severity === "error");
  return report;
}

export function formatIssue(issue: FileIssue): string {
  const file = relative(process.cwd(), issue.file) || issue.file;
  return `${file}: ${issue.severity}: ${issue.field}: ${issue.reason.replace(/[\r\n]+/g, " ")}`;
}

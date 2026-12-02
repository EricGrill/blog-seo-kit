#!/usr/bin/env node
import { checkPagesConfig, formatPagesIssue } from "./pages-cms.js";
import { formatIssue, validatePosts } from "./validate-posts.js";

const usage = [
  "Usage: blog-seo-kit check <postsDir|postFile>",
  "       blog-seo-kit check-pages <path/to/.pages.yml> [--collection <name>]...",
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

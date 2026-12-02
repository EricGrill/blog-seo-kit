#!/usr/bin/env node
import { formatIssue, validatePosts } from "./validate-posts.js";

const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
  console.log("Usage: blog-seo-kit check <postsDir|postFile>");
} else if (args.length !== 2 || args[0] !== "check" || !args[1]) {
  console.error("Usage: blog-seo-kit check <postsDir|postFile>");
  process.exitCode = 2;
} else {
  const report = await validatePosts(args[1]);
  for (const issue of report.issues) console.error(formatIssue(issue));
  const errors = report.issues.filter((issue) => issue.severity === "error").length;
  const warnings = report.issues.length - errors;
  console.log(`Checked ${report.postsChecked} posts in ${report.filesChecked} files: ${errors} errors, ${warnings} warnings.`);
  process.exitCode = report.valid ? 0 : 1;
}

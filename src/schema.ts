import { z } from "zod";

const nonEmpty = z.string().refine((value) => value.trim().length > 0, "Must not be blank");
const length = (value: string) => Array.from(value).length;
const seoText = (max: number) => nonEmpty.refine(
  (value) => length(value) <= max,
  `Must be at most ${max} characters`,
);

const absoluteUrl = z.string()
  .regex(/^https?:\/\/[^\s\\]+$/, "Must be an absolute HTTP(S) URL")
  .pipe(z.url({ protocol: /^https?$/ }));

const imagePath = nonEmpty.refine(
  (value) => value === value.trim()
    && !/^[a-z][a-z\d+.-]*:/i.test(value)
    && !value.startsWith("//")
    && !/[\u0000-\u001f\\]/.test(value)
    && value.split("/").some((part) => part !== "" && part !== "." && part !== ".."),
  "Must be an image path or absolute HTTP(S) URL",
);

/** Shared hard rules. Unknown site fields are retained; known fields never coerce. */
export const postSchema = z.object({
  title: seoText(70),
  description: seoText(170),
  date: z.iso.date(),
  updated: z.iso.date().optional(),
  author: nonEmpty,
  tags: z.array(nonEmpty).min(1).max(5),
  image: z.union([absoluteUrl, imagePath], { error: "Must be an image path or absolute HTTP(S) URL" }),
  imageAlt: nonEmpty,
  canonical: absoluteUrl.optional(),
  draft: z.boolean().default(false),
}).passthrough();

export type Post = z.infer<typeof postSchema>;

export interface PostIssue {
  severity: "error" | "warning";
  field: string;
  reason: string;
}

export type PostValidation =
  | { success: true; data: Post; issues: PostIssue[] }
  | { success: false; issues: PostIssue[] };

/** Zod has no warning level; this companion reports advisory SEO lengths. */
export function getPostWarnings(input: unknown): PostIssue[] {
  if (!input || typeof input !== "object") return [];
  const data = input as Record<string, unknown>;
  const issues: PostIssue[] = [];
  for (const [field, min, max, hardMax] of [
    ["title", 30, 60, 70],
    ["description", 110, 160, 170],
  ] as const) {
    const value = data[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const count = length(value);
    if (count <= hardMax && (count < min || count > max)) {
      issues.push({ severity: "warning", field, reason: `Recommended length is ${min}–${max} characters; got ${count}` });
    }
  }
  return issues;
}

export function validatePost(input: unknown, schema: z.ZodType<Post> = postSchema): PostValidation {
  const result = schema.safeParse(input);
  const issues = getPostWarnings(input);
  if (result.success) return { success: true, data: result.data, issues };
  issues.unshift(...result.error.issues.map((issue): PostIssue => ({
    severity: "error",
    field: issue.path.map(String).join(".") || "frontmatter",
    reason: issue.message,
  })));
  return { success: false, issues };
}

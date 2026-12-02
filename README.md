# blog-seo-kit

One Zod schema for fleet blog frontmatter, with a build-time checker for Markdown,
MDX, and JSON articles. Node **22+**, TypeScript, ESM. Missing fields, wrong types,
invalid dates/URLs, and hard SEO length limits fail validation. Recommended SEO
lengths produce warnings without failing the build. Drafts follow the same rules.

## Contract

| Field | Type | Rule |
| --- | --- | --- |
| `title` | string | Required, nonblank. Recommend 30–60 characters; warn at 1–29 or 61–70; error above 70. |
| `description` | string | Required, nonblank. Recommend 110–160 characters; warn at 1–109 or 161–170; error above 170. |
| `date` | string | Required, real ISO calendar date `YYYY-MM-DD` of first publication. |
| `updated` | string | Optional, real ISO calendar date `YYYY-MM-DD` of the last substantive edit. |
| `author` | string | Required, nonblank author name. |
| `tags` | string[] | Required, 1–5 nonblank strings. |
| `image` | string | Required, nonblank relative/root-relative file path or absolute HTTP(S) URL. |
| `imageAlt` | string | Required when an image is present; because `image` is required, every post needs nonblank alt text. |
| `canonical` | string | Optional, absolute HTTP(S) URL. Relative URLs are errors. |
| `draft` | boolean | Optional, defaults to `false`. Strings such as `"false"` are errors. |

Lengths count Unicode code points, including spaces. Blank strings are errors,
not length warnings. Text is not trimmed or truncated. Optional means omitted;
`null` and empty strings do not stand in for dates or URLs. Dates are deliberately
date-only: convert existing timestamps during migration without inventing a
publication date. No date-order rule is imposed by this shared schema.

`postSchema` validates known fields strictly and passes extra site fields through.
It does not fetch URLs or check whether image files exist. `slug` is **not a shared
frontmatter field**: derive it from the filename and keep existing URLs stable.
A legacy `slug` is tolerated as an extra field but never used by this checker.
The checker does not rewrite posts, filter drafts, or execute Markdown/MDX.

## Adopt in a site

The public repository follows [blog-vale-kit's versioned-ref adoption](https://github.com/EricGrill/blog-vale-kit).
**`v1` is pending Eric's approval of the implementation PR; it is not available yet.**
For evaluation, install the reviewed branch's exact commit SHA in place of `v1`.
After approval and the tag exists:

```sh
npm install --save-dev 'github:EricGrill/blog-seo-kit#v1'
```

Commit the site's lockfile. Git installation runs `prepare` to compile the package;
do not disable installation scripts. No npm registry publication is required.
Use the same reviewed ref in every site, then update deliberately when adopting a
new release. Install build dependencies in CI before running the site's build.

For a Next.js site, add the check directly to the build command so a missing or
invalid field stops the build, even if the loader only logs errors:

```json
{
  "scripts": {
    "check:posts": "blog-seo-kit check content/blog",
    "build": "npm run check:posts && next build"
  }
}
```

Use the site's path from the audit below. Run locally with
`npx --no-install blog-seo-kit check content/blog`.

```text
content/blog/example.md: error: description: Must be at most 170 characters
content/blog/example.md: warning: title: Recommended length is 30–60 characters; got 24
```

Exit codes: **0** valid (including warnings), **1** validation/read/parse failure,
**2** incorrect CLI usage. `--help` prints usage. The checker collects errors across
files; a malformed document does not prevent checking the other posts.

Directory scans recurse through `.md`, `.mdx`, and files named `articles.json`.
Hidden entries, `node_modules`, and symlinks inside the tree are skipped. Other JSON
files, such as DogWhiz's `sources.json`, are not posts. An explicit `.md`, `.mdx`, or
`.json` file is also accepted; JSON may be one object or an array. JSON diagnostics
include the zero-based record index, e.g. `[2].imageAlt`. Missing paths, empty post
directories, empty article lists, missing frontmatter fences, duplicate YAML keys,
and malformed YAML/JSON fail the check. YAML 1.2 keeps unquoted dates as strings.

### Programmatic use and site rules

```ts
import { postSchema, validatePost, type Post } from "blog-seo-kit/schema";

const post: Post = postSchema.parse(frontmatter); // hard rules + draft default
const result = validatePost(frontmatter);        // hard rules AND warnings
if (!result.success) throw new Error(JSON.stringify(result.issues));
for (const issue of result.issues) console.warn(issue.field, issue.reason);
```

Zod does not have warning severity. Calling `postSchema.parse` alone checks hard
rules; use `validatePost`, `getPostWarnings`, or the CLI to surface recommendations.
`validatePost` returns `{ success, issues, data }` on success and `{ success, issues }`
on failure. Each issue has `severity`, `field`, and `reason`.

For Aircraft Spa, retain `excerpt` and enforce its existing equality rule in a
site-owned script, e.g. `scripts/check-posts.mjs`:

```js
import { postSchema, validatePosts, formatIssue } from "blog-seo-kit";

const schema = postSchema.refine(
  (post) => post.excerpt === post.description,
  { path: ["excerpt"], message: "Must be the same sentence as description" },
);
const report = await validatePosts("content/blog", { schema });
for (const issue of report.issues) console.error(formatIssue(issue));
if (!report.valid) process.exitCode = 1;
```

Set `check:posts` to `node scripts/check-posts.mjs`. Site refinements belong in the
site and should add constraints to the shared schema. They must not weaken it.
Unknown fields are retained but not validated unless the site extends the schema.

`validatePosts(dir, options?)` returns `{ valid, filesChecked, postsChecked, issues }`.
Each issue also has an absolute `file` path; `formatIssue` produces a printable path
relative to the working directory. `options.schema` accepts a site schema returning
`Post`. `options.exclude` accepts exact paths relative to the directory (not globs):

```js
const report = await validatePosts("ninety-plus/content/blog", {
  exclude: ["README.md", "ai-meeting-notes-vs-facilitation.handoff.md"],
});
```

Copy the site's full, reviewed `.pages.yml` exclusion list into its script rather
than hiding validation failures. The CLI does not automatically read Pages CMS
configuration. Keep the script's post scope consistent with the site's loader.

### Build-time loader decision

Choose **Content Collections** for the site migration tickets. Its
[Next.js adapter](https://github.com/sdorra/content-collections/blob/main/docs/adapter/next.mdx)
integrates collection generation with the Next.js build, and its
[Standard Schema interface](https://github.com/sdorra/content-collections/blob/main/docs/deprecations/schema-as-function.mdx)
accepts the exported Zod schema directly. This keeps SEO validation in one package
while App Router server components consume generated typed collections.

[Velite](https://velite.js.org/guide/define-collections) also provides Zod schemas
and useful Markdown, MDX, and image transforms. Its
[Next.js guide](https://velite.js.org/guide/with-nextjs) describes build integration.
Content Collections is the default here because its dedicated Next.js adapter and
validator-independent schema boundary fit sharing this contract across sites;
asset processing is not a requirement of this ticket. Neither loader is a runtime
dependency of this small kit. Contentlayer is not used.

Install `@content-collections/core`, `@content-collections/next`, and `zod` in the
site, following the linked adapter instructions. Example `content-collections.ts`:

```ts
import { defineCollection, defineConfig } from "@content-collections/core";
import { z } from "zod";
import { postSchema } from "blog-seo-kit/schema";

const posts = defineCollection({
  name: "posts",
  directory: "content/blog",
  include: ["**/*.md", "**/*.mdx"],
  schema: postSchema.extend({ content: z.string() }),
});

export default defineConfig({ content: [posts] });
```

Wrap `next.config.mjs` with `withContentCollections`, add the generated
`content-collections` TypeScript path alias, and ignore `.content-collections/` as
the adapter documents. Use `_meta.path` for filename-derived routes. Keep the
explicit `check:posts && next build` gate above for advisory output and reliable
failure. The loader example needs the same exclusions/refinements as the check.

DogWhiz can retain its JSON reader and validate `articles.json` before building;
it does not need to adopt a Markdown loader. SplitDinner can define two Content
Collections collections with `include: "*.md"`, rooted at `src/content/blog` and
`src/content/blog/sr`. One CLI check of `src/content/blog` validates both languages
recursively without treating matching filenames as duplicate slugs.

## Post PR checks (`post-check`)

`blog-seo-kit post-check` is one provider-neutral command for every post PR. Run it
from the site's existing GitLab CI or Local CI on the exact commit under test. It
needs Node 22+, `git`, `bash`, `tar`, and network access to GitHub for the first
tool download. It does not need GitHub Actions, tokens, or extra permissions.

```sh
npx --no-install blog-seo-kit post-check \
  --base "$BASE_REF" --posts content/posts \
  --route /blog/=content/posts --site-url https://stencilwash.com
```

It checks only the posts the change adds or modifies (`git diff base...HEAD`),
so old posts with known problems do not block new work. A full-site run can be
added later. `--head` defaults to `HEAD` and must be the checked-out commit;
the command refuses to check anything else.

| Check | What fails (error) | What only warns |
| --- | --- | --- |
| Frontmatter | `blog-seo-kit check` errors for each changed post | `check` warnings (recommended lengths) |
| Links | Internal links that do not resolve | External links that fail in lychee (sites go down) |
| Prose | Nothing by default; Vale `error` alerts with `--vale-fail-on-error` | Every other Vale alert |
| Images | Markdown, HTML, or JSX images with no alt text; local images (and the frontmatter `image`) not in the repo | — |

**Internal links** are links that are relative, root-relative, or on `--site-url`.
They are resolved against the checkout in this order:

1. `--route <prefix>=<dir>`: `/blog/my-post` must be `content/posts/my-post.md`
   (or `.mdx`, or `my-post/index.md`). Declare each post route; a dynamic Next.js
   route such as `blog/[slug]` never proves that one URL exists.
2. A file in `--public-dir` (default `public`).
3. A static Next.js `app`/`src/app` page or route handler (route groups and
   `sitemap.ts`/`robots.ts` included), or a `pages`/`src/pages` page.

Relative links resolve against the post's file. Use `--exclude <regex>` for
redirects and rewrites the command cannot see; the same list goes to lychee as
`--exclude`. External links are checked with the pinned **lychee 0.24.2**
(SHA-256-verified download) and only produce warnings. Remote images are
checked as external links; an image is "in the repo" only when it is local.

**Prose** runs Vale with the site's `.vale.ini` when it exists (`--vale auto`,
the default; `on` makes a missing `.vale.ini` an error, `off` skips it). It
fetches [blog-vale-kit](https://github.com/EricGrill/blog-vale-kit) at the pinned
commit `ad08b5b`, installs that kit's pinned Vale 3.27.0 with `install-vale.sh`,
and refreshes `styles/Base` with `install-base-styles.sh`, as the kit's own
workflow does. No rules are copied into this package. `--vale-kit <dir>` uses a
local kit checkout instead.

JSON article lists (`articles.json`) get the frontmatter check only.

### Report and exit status

```text
blog-seo-kit post-check: 1 changed post file(s) at 6f52056… (merge base 42a731b5f8fe)
  content/posts/pilot-bad-post.md
frontmatter: ran
links: ran
prose: ran
images: ran
content/posts/pilot-bad-post.md:3: error: frontmatter: description: Must be at most 170 characters
content/posts/pilot-bad-post.md:12: error: links: Internal link /blog/this-post-does-not-exist does not resolve: …
content/posts/pilot-bad-post.md:12: warning: prose: Base.AIPhrases (suggestion): 'It is important to note' sounds like generic AI prose. …
content/posts/pilot-bad-post.md:13: warning: links: External link https://github.com/… failed: Rejected status code: 404 Not Found
Result: FAIL: 2 error(s), 2 warning(s).
```

Exit codes: **0** pass (warnings allowed), **1** at least one error, **2** usage
error (bad option, unknown ref, `--head` not checked out), **3** a tool could not
run (download, checksum, lychee, or Vale failure). A tool failure is never a
pass. `--json <file>` also writes the report (head SHA, base, files, per-check
status, and findings) for a CI artifact. Run `blog-seo-kit --help` for options.

### Caching

Tools and lychee's `.lycheecache` (one day; failures are not cached) live in
`--cache-dir`, else `$BLOG_SEO_KIT_CACHE`, else `~/.cache/blog-seo-kit`. Point it
at a directory the runner keeps between jobs.

### Local CI (maul)

Local CI checks out the PR head merged with its base and exposes the base as
`$LCI_BASE`, so the checked-out `HEAD` is the exact commit it reports on. The
site adds the kit as a dev dependency (`github:EricGrill/blog-seo-kit#v1`), and
its entry in AgentBridge's `config/local-ci.json` gets one step after `install`:

```json
{
  "name": "post-check",
  "when": "^content/posts/",
  "run": "BLOG_SEO_KIT_CACHE=/root/.npm/_blog-seo-kit npx --no-install blog-seo-kit post-check --base \"$LCI_BASE\" --posts content/posts --route /blog/=content/posts --site-url https://stencilwash.com"
}
```

`/root/.npm` is the runner's persistent `local-ci-npm` volume, so the tools and
`.lycheecache` survive between runs. The runner posts the `local-ci` commit
status on the exact PR head: red when this step exits non-zero.

**Report-back gap:** Local CI comments on the PR (last 60 log lines) only when a
run fails. Warnings on a green run, and the full report, stay in the runner's log
on maul (`~/local-ci/logs/<owner>__<repo>/<pr>-<sha>.log`). Changing that belongs
to the runner, not to this kit; no extra permission or bypass is added here.

### GitLab CI

GitLab reports the pipeline result on the merge request's commit itself.

```yaml
post-check:
  image: node:22-trixie
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
      changes: [content/posts/**/*]
  variables:
    GIT_DEPTH: 0
    BLOG_SEO_KIT_CACHE: $CI_PROJECT_DIR/.cache/blog-seo-kit
  cache:
    key: blog-seo-kit
    paths: [.cache/blog-seo-kit]
  script:
    - npm ci
    - npx --no-install blog-seo-kit post-check --base "$CI_MERGE_REQUEST_DIFF_BASE_SHA" --posts content/posts --json post-check.json
  artifacts:
    when: always
    paths: [post-check.json]
```

GitLab has no built-in comment for warnings either; they are in the job log and
the `post-check.json` artifact.

## Fleet field audit (2026-12-02)

Read all 11 sites from
[PostForge's registry](https://github.com/EricGrill/postforge/blob/main/src/lib/integrations/sites.ts)
and each linked `.pages.yml` on its default branch. Table headers are the **new**
names; cells are the **current CMS** names or required migration. `—` means absent
from that CMS collection, not proof that no historic post ever used the field.
These are migration instructions, not automatic aliases accepted by the schema.

Every site already calls its heading `title`. `description` and `date` are the
most common summary/publication keys; `author`, `tags`, and `image` retain existing
names where present. The shared field names match the issue's exact contract.

| Site / CMS source | Collection and path |
| --- | --- |
| [ericgrill](https://github.com/EricGrill/ericgrill-website/blob/master/.pages.yml) | `posts`: `content/posts/*.mdx` |
| [quarterrock](https://github.com/EricGrill/quarterrock/blob/main/.pages.yml) | `posts`: `ninety-plus/content/blog/*.md` (CMS excludes notes/handoffs) |
| [splitdinner](https://github.com/EricGrill/splitdinner/blob/master/.pages.yml) | `posts-en`: `src/content/blog/*.md`; `posts-sr`: `src/content/blog/sr/*.md` (same fields) |
| [voicelegacysolutions](https://github.com/EricGrill/voicelegacysolutions.com/blob/main/.pages.yml) | `posts`: `content/blog/*.mdx` |
| [blinkcfo](https://github.com/EricGrill/blinkcfo.com/blob/main/.pages.yml) | `posts`: `src/content/blog/*.md` |
| [dogwhiz](https://github.com/EricGrill/dogwhiz.com/blob/main/.pages.yml) | `articles`: `src/content/blog/articles.json`, one JSON list |
| [stencilwash](https://github.com/EricGrill/stencilwashwebsite/blob/master/.pages.yml) | `posts`: `content/posts/*.md` (CMS has four exclusions) |
| [altitudewithattitude](https://github.com/EricGrill/altitudewithattitude/blob/main/.pages.yml) | `posts`: `content/blog/*.md` |
| [aircraftspa](https://github.com/EricGrill/aircraftspa/blob/main/.pages.yml) | `posts`: `content/blog/*.md` |
| [tellforever](https://github.com/EricGrill/tellforever-platform/blob/main/.pages.yml) | `posts`: `apps/www/content/blog/*.md` |
| [deliverylogs](https://github.com/EricGrill/deliverylogs/blob/feature/v1-implementation/.pages.yml) | `posts`: `content/blog/*.md`; audited default `feature/v1-implementation`, not production `master` |

| Site | `title` | `description` | `date` | `updated` | `author` | `tags` |
| --- | --- | --- | --- | --- | --- | --- |
| ericgrill | `title` (also `seoTitle`) | `description`; currently `excerpt` supplies meta description | `date` | — | — add | `topics` → string list |
| quarterrock | `title` | `excerpt` → rename | `publishedAt` → rename; preserve `archiveDate` separately | — | `author` | — add |
| splitdinner (EN + SR) | `title` | `description` | `date` | — | `author` | `tags` |
| voicelegacysolutions | `title` | `description` | `publishedAt` → rename | — | `author` | `tags` (make required) |
| blinkcfo | `title` | `excerpt` → rename | `publishedAt` → rename | — | `author` | — add |
| dogwhiz | `title` | `description` | `firstPublishedAt` → rename; **not** `archiveDate` | — | — add | — add; `category` is separate |
| stencilwash | `title` (also `metaTitle`) | `metaDescription` → rename; retain card `excerpt` | `publishedAt` → date-only | `updatedAt` → date-only | `author.name` → string; preserve profile data separately | `tags[].name` → string list; preserve tag metadata separately |
| altitudewithattitude | `title` | `description` | `date` | — | `author` | — add; `category` is separate |
| aircraftspa | `title` | `description` + identical `excerpt` | `date` | — | `author` | `tags` |
| tellforever | `title` | `description` | `date` | — | — add | — add |
| deliverylogs | `title` | `description` | `date` | — | — add | `keywords` → review/curate 1–5 tags; retain `category` |

| Site | `image` | `imageAlt` | `canonical` | `draft` | Current slug handling → target |
| --- | --- | --- | --- | --- | --- |
| ericgrill | `heroImage` → rename | — add | — | `draft` | Filename; optional `slug` copy → filename |
| quarterrock | — add | — add | — | — defaults false | Required `slug` matches filename → filename |
| splitdinner (EN + SR) | `image` | — add in both languages | — | — defaults false | Filename pair → retain matching EN/SR filenames |
| voicelegacysolutions | — add | — add | — | — defaults false | Filename → filename |
| blinkcfo | — add | — add | — | — defaults false | Required `slug` matches filename → filename |
| dogwhiz | — add explicit cover path/URL | `imageAlt` | — | — add from reviewed publication state | Per-record `slug` in JSON → retain in site adapter until one-file-per-post migration |
| stencilwash | `featuredImage` → rename | `featuredImageAlt` → rename | `canonicalUrl` → rename; omit null | `status === "draft"` → boolean | Required `slug` matches filename → filename |
| altitudewithattitude | `image` (make required) | — add | — | — defaults false | Required `slug` matches filename → filename |
| aircraftspa | `image` | — add | — | — defaults false | Filename → filename |
| tellforever | — add | — add | — | — defaults false | Required `slug` matches filename → filename |
| deliverylogs | `image` (make required) | — add | — | — defaults false | Filename → filename |

Migration notes:

- **DogWhiz:** `archiveDate` is editorial, and `firstPublishedAt` can be missing or
  deliberately null. Review first-publication history instead of copying archive
  dates or defaulting those articles to published. Each JSON record must satisfy
  the same contract after migration. A single `articles.json` filename cannot
  identify individual article routes: preserve existing record slugs in the site
  adapter; do not add a required slug field to this shared schema or silently
  change URLs. Preserve `imageCaption`, sections, sources, and other prose fields.
- **Aircraft Spa:** preserve its `description === excerpt` rule via the site
  refinement above. The generic schema tolerates `excerpt` but does not enforce
  this site-only relationship for every other blog.
- **SplitDinner:** audit both language collections, add localized alt text to
  both, and keep translation filenames unchanged. There is no CMS `lang` or
  `translationOf` field to migrate.
- **StencilWash:** preserve nested author/tag information under site-specific
  fields while supplying the shared scalar/list shape. Dates currently include
  timestamps and offsets. Convert deliberately; do not simply replace them with
  build dates. Keep categories, reviewer, ordering, and view counts as extras.
- **EricGrill:** unify metadata consumers around `description`; today the CMS
  distinguishes it from the `excerpt` actually used for metadata. Keep `seoTitle`
  as an extra only if still needed; it does not exempt `title` from the contract.
- **Quarterrock:** preserve `archiveDate`, exclude non-post notes explicitly, and
  repair the malformed/folded YAML cases documented by its CMS before adoption.
- **DeliveryLogs:** this audit reads the registry/default branch only. The site
  migration must resolve its production/default branch mismatch separately.

Update each site's `.pages.yml`, loader, metadata consumer, and content together in
its own migration ticket. Do not manufacture authors, dates, covers, or alt text
just to make validation pass. This repository does not modify fleet content.

## Develop and release

```sh
npm ci
npm run check
npm run test:package
```

Vitest covers each schema rule and length boundary, passthrough/default behavior,
site refinements, recursive multilingual posts, JSON lists, parser failures, and
CLI output/exit codes, and `post-check` against throwaway git repositories (changed-post
selection, internal links, Next.js routes, images and alt text, exit codes). CI runs the build, typecheck, tests, and a packed-package
installation/import/CLI smoke test on Node 22 and 24. `npm run build` emits
JavaScript and declarations into `dist`.

The initial PR intentionally creates **no tag**. After Eric explicitly approves
the PR and the authorized merge service merges it, the release owner cuts an
annotated `v1` tag at the approved default-branch commit and pushes that tag. Never
tag the unapproved branch. Site adoption then pins `#v1` (or its immutable commit)
and commits the resulting lockfile. Approval/tagging is a separate release step;
this package contains no automatic release or deployment workflow.

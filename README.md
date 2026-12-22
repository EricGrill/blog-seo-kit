# blog-seo-kit

One Zod schema for fleet blog frontmatter, with a build-time checker for Markdown,
MDX, and JSON articles, and a shared Pages CMS field block with a config checker. Node **22+**, TypeScript, ESM. Missing fields, wrong types,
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
**`v1` is available as an immutable release tag.** It resolves to reviewed commit
`f156ac73962dcff4966a5706b662a1a3b3e4680e` (PRs #1–#4). Install it with:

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
| Images | Markdown images with empty alt text (`![](...)`), HTML or JSX images with no `alt` attribute; local images (and the frontmatter `image`) not in the repo | — |

An explicit `alt=""` on an HTML or JSX image is accepted: it is the standard way to
mark a decorative image. Markdown has no way to say "decorative", so `![](...)` fails.

`--posts` paths are relative to the repository root and must exist; a mistyped
path (or one relative to a subdirectory) is a usage error (exit 2), never a
vacuous pass.

**Internal links** are links that are relative, root-relative, or on `--site-url`.
They are resolved against the checkout in this order:

1. `--route <prefix>=<dir>`: `/blog/my-post` must be `content/posts/my-post.md`
   (or `.mdx`, or `my-post/index.md`). Declare each post route; a dynamic Next.js
   route such as `blog/[slug]` never proves that one URL exists.
2. A file in `--public-dir` (default `public`).
3. A static Next.js `app`/`src/app` page or route handler (route groups and
   `sitemap.ts`/`robots.ts` included), or a `pages`/`src/pages` page.

**Generated post images.** Some sites serve a post's share image from a route
handler (`blog/[slug]/share-image/route.tsx`) instead of a file, so the frontmatter
`image` is a URL such as `https://quarterrock.com/blog/my-post/share-image`. There
is no file to find, and a dynamic route never proves one URL exists. Declare the
image name with `--generated-image share-image` (repeatable; `generatedImages` in
the API). An image at `<post URL>/<name>` then resolves exactly when that post
exists under a declared `--route`. An image for a post that does not exist still
fails, and so does any other missing image. `--exclude` never applies to images.

Relative links resolve against the post's file. Use `--exclude <regex>` for
redirects and rewrites the command cannot see; the same list goes to lychee as
`--exclude`. Links to the `--site-url` origin (with or without `www.`) are
resolved against the checkout and excluded from lychee, so links to sibling posts
that are not deployed yet do not warn. External links are checked with the pinned **lychee 0.24.2**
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

## IndexNow sitemap submissions

Submit URLs present in the current local sitemap but absent from the previous one:

```sh
npx --no-install blog-seo-kit indexnow \
  --host example.com --key "$INDEXNOW_KEY" \
  --key-location https://example.com/indexnow-key.txt \
  --current public/sitemap.xml --previous .cache/previous-sitemap.xml
```

All sitemap URLs and the key location must be absolute HTTP(S) URLs on `--host`.
Omitting `--previous`, or naming a previous file that does not exist, submits all
current URLs. Requests contain at most 10,000 URLs. Only HTTP 200 and 202 count as
success; every request logs its status and URL count, and any failed request makes
the exit status 1. Missing or malformed current XML and malformed previous XML also
fail. The command never writes either sitemap. Archive or copy the current sitemap
to the previous-state location only after a successful release run. Usage errors
exit 2. `parseSitemapXml` and `changedSitemapUrls` expose the pure parsing and diff
helpers for programmatic use.

## Pages CMS fields

`pages-cms/post-fields.yml` is the shared Pages CMS field block for this schema:
the ten fields above, in schema order, with the same labels, help text (including
the SEO length ranges), and widgets on every site. `date` and `updated` use the
`date` widget stored as `yyyy-MM-dd`, `image` uses the `image` widget, `tags` is a
list of 1–5 strings, and `draft` is a `boolean`. `title` and `description` stop at
the hard limits (70 and 170 characters). Pages CMS field reference:
<https://pagescms.org/docs/configuration/>.

### Paste the block into a site

1. Open the site's `.pages.yml` and find the posts entry under `content:`: a
   `type: collection` (one file per post), or a `type: file` with `list: true`
   (one array file, like DogWhiz's `articles.json`).
2. Copy the entries from `node_modules/blog-seo-kit/pages-cms/post-fields.yml`
   (everything from `- name: title` on) and paste them as the **first** items of
   that entry's `fields:` list. Indent them to match the other fields.
3. Delete the site's old fields for the same data (for example `excerpt` used as
   the description, `publishedAt`, `heroImage`). Migrate the content in the same
   change; see the field audit below.
4. If the site has more than one media library, add `options: { media: <name> }`
   to `image`. That is the only change the check allows inside the block. Without
   it, Pages CMS uses the first library.
5. Run the check, and add it to CI next to `check:posts`:

```sh
npx --no-install blog-seo-kit check-pages .pages.yml
```

Keep these SEO fields first. PostForge writes skeleton frontmatter in `.pages.yml`
field order, so the same order gives the same skeleton on every site.

**Site-specific fields stay below the block**, in the site's own order: `slug`
(where the site still stores it), `excerpt`, `category`, `order`, `archiveDate`,
`imageCaption`, DogWhiz's article sections, sources and related lists, and the
`body` field. These are not part of the shared contract. `postSchema` passes them
through and sites validate them in their own scripts. A site may keep a legacy
field under its old name as an extra (Aircraft Spa's `excerpt`, for instance), as
long as the shared field is also present.

`updated` defaults to empty because Pages CMS otherwise fills a new date field with
today's date. `draft` has no default, so PostForge skeletons start as drafts;
`postSchema` treats a missing `draft` as `false`.

### Check a site's config

Trimmed output for DogWhiz's current shape:

```text
$ blog-seo-kit check-pages .pages.yml
.pages.yml: error: articles.date: Renamed: "firstPublishedAt" must be named "date"
.pages.yml: error: articles.author: Missing
.pages.yml: error: articles.imageAlt: Differs from the block: type is "text"; the block has "string"
.pages.yml: warning: articles.imageAlt: Wording differs from the block: label is "Image alt"; the block has "Cover image alt text"
.pages.yml: error: articles.fields: SEO fields must be the first fields, in this order: title, description, ...
Checked SEO fields in articles: 11 errors, 4 warnings.
```

By default the check reads every collection and `list: true` file (groups
included) whose name or label contains post, blog, journal, article or news, so
SplitDinner's `posts-en` and `posts-sr` are both checked. With none, it checks the
first one. Pass `--collection <name>` (repeatable) to choose. It reports:

- **Missing**: an SEO field is not in the collection.
- **Renamed**: the field is absent but a known old name (`excerpt`, `publishedAt`,
  `firstPublishedAt`, `heroImage`, `featuredImageAlt`, `canonicalUrl`, `topics`,
  ...) or a case/dash/underscore variant (`image_alt`) is present.
- **Differs**: the widget, `required`, `list`, `pattern`, `default` or options
  differ from the block.
- **Order**: the SEO fields are not the first fields, in block order.
- **Wording** (warning): the label or help text differs.

Exit codes match `check`: **0** no errors (warnings allowed), **1** errors or an
unreadable file, **2** incorrect usage. From code, use `checkPagesConfig(path,
{ collections })` or `checkPagesConfigText(yaml)`; `postFields()` returns the block.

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
site refinements, recursive multilingual posts, JSON lists, parser failures,
Pages CMS field/schema agreement, Next.js SEO helpers, and CLI output/exit codes.
`post-check` tests use throwaway git repositories for changed-post selection,
internal links, Next.js routes, images and alt text. CI runs the build, typecheck,
tests, and a packed-package installation/import/CLI smoke test on Node 22 and 24.
`npm run build` emits JavaScript and declarations into `dist`.

### v1 release

Immutable tag target: `f156ac73962dcff4966a5706b662a1a3b3e4680e`,
the reviewed `main` containing PRs #1–#4. Released on 2026-12-02 under
CHA-6762 following the product owner’s instruction to proceed with this target.

Changelog:

- Shared Zod frontmatter schema and build-time Markdown, MDX, and JSON checks,
  including SEO length warnings and site-specific refinements ([#1](https://github.com/EricGrill/blog-seo-kit/pull/1)).
- Shared Pages CMS SEO fields and `check-pages` configuration validation
  ([#2](https://github.com/EricGrill/blog-seo-kit/pull/2)).
- Next.js metadata, BlogPosting/BreadcrumbList JSON-LD, sitemap, and robots
  helpers that preserve site-owned URLs and dates ([#3](https://github.com/EricGrill/blog-seo-kit/pull/3)).
- Provider-neutral `post-check` for changed-post frontmatter, links, prose,
  and images, with pinned tools and machine-readable reports
  ([#4](https://github.com/EricGrill/blog-seo-kit/pull/4)).

### Release procedure and v1.x updates

1. Run the checks above on the proposed release commit. For Next.js helper
   changes, also run both supported-major consumer tests documented below.
2. Record the exact default-branch commit and changelog for Eric's approval.
   Wait for explicit approval before creating any release tag. Never tag an
   unapproved branch or assume approval carries over to a different commit.
3. The release owner creates and pushes an annotated tag at the approved commit:
   initially `v1`, then a new `v1.x` tag (for example, `v1.1`) for each compatible
   fix or addition. **Never move, delete, or re-point an existing release tag.**
   `v1` is an immutable initial release, not a floating major-version alias.
4. After `v1` exists, remove the pending-approval notice in the adoption section
   and record the released target here. Sites adopt `#v1` and commit their
   lockfiles. Later fixes require deliberately updating to the new `#v1.x` ref
   and lockfile; an existing `#v1` installation does not pick up those fixes.
5. Open a separate PR for each site, run `npm run check:posts` and its build,
   and leave the PR for Eric's review. Do not merge these PRs automatically.

Tagging is a separate release step. This package contains no automatic release
or deployment workflow, and no npm registry publication is required.

## Next.js metadata, structured data and crawl routes

Import the helpers from **`blog-seo-kit/next`** in App Router server code. They use
Next's built-in `Metadata` and `MetadataRoute` types and work with Next.js **15 and
16**. Next is an optional peer: schema/CLI consumers do not need to install it.
The helpers import Next and `schema-dts` only as types; they add no Next runtime,
React component, `next-seo`, or `next-sitemap` dependency to a site.

### Site configuration and URL contract

Each site owns its route builder. The kit never constructs a `/blog`, `/articles`,
or language-prefixed post route. `post.canonical`, when supplied, takes precedence
over `site.postUrl(post)` in **all three** metadata, JSON-LD and sitemap outputs.
Both must be absolute HTTP(S) URLs. They are validated and returned unchanged:
no hostname, case, percent-encoding, query, or trailing-slash normalization.
Use the current live canonical, including `www` where applicable; do not derive a
new slug from the title. Explicit cross-domain canonicals also take precedence;
filter those posts before `blogSitemap` if your sitemap must contain only local URLs.

```ts
// lib/blog-seo.ts (the routes in this example belong to this example site)
import type { Post } from "blog-seo-kit/schema";
import type { SiteConfig } from "blog-seo-kit/next";

export type RoutedPost = Post & { slug: string };
export const site: SiteConfig<RoutedPost> = {
  domain: "https://www.example.com", // origin only, optional final slash
  name: "Aircraft Journal",
  defaultAuthor: { name: "Example Author", url: "https://www.example.com/about" },
  defaultOgImage: "/images/default.webp",
  logo: "/logo.png",
  postUrl: (post) => `https://www.example.com/articles/${post.slug}`,
  breadcrumbs: () => [
    { name: "Home", url: "https://www.example.com" },
    { name: "Articles", url: "https://www.example.com/articles" },
  ],
};
```

`SiteConfig<T>` preserves the site's own fields in callbacks, e.g. a filename slug,
locale, or archived route. `domain`, `name`, `defaultAuthor`, `defaultOgImage`,
`logo`, and `postUrl` are required. `defaultAuthor` may also be a name string.
`breadcrumbs(post)` supplies ancestors only; the current post is appended with
one-based positions. Without that callback, the list contains the site home and
post, with no guessed index route. Localize ancestor names/URLs in the callback.

Images and logo accept root-relative paths, paths relative to the origin, or
absolute HTTP(S) URLs. They become absolute URLs; remote image URLs stay unchanged.
The helpers do not invent image dimensions. `postMetadata` includes image alt text
on both Open Graph and Twitter, an article type, authors, tags, published time,
and modified time. Next renders `article:published_time` and
`article:modified_time` from `openGraph.publishedTime` / `modifiedTime`.

`postJsonLd` returns `{ "@context": "https://schema.org", "@graph": [...] }`, with
one `BlogPosting` and one `BreadcrumbList`, typed with `schema-dts`. Its default
publisher is an `Organization` using the site name, domain and logo. Set optional
`site.publisher` to an existing `Person` or richer `Organization` to preserve a
site's established identity (ericgrill.com uses a `Person`). The default author's
profile URL is retained for posts by that author, never assigned to guest authors.

The helpers accept `Post` or a narrower `SeoPost` adapter with required `title`,
`description`, `date` and optional remaining SEO fields. Omitted author/image use
site defaults; a fallback image uses the site name as alt text. This convenience
for existing loaders **does not relax `postSchema`**: validate migrated posts with
the strict schema before calling the helpers. Helpers do not parse or repair dates.

### Page metadata and JSON-LD

```tsx
// app/articles/[slug]/page.tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { postMetadata, postJsonLd } from "blog-seo-kit/next";
import { site } from "@/lib/blog-seo";
import { getPostBySlug } from "@/lib/posts"; // returns RoutedPost | undefined

type Props = { params: Promise<{ slug: string }> };

async function publishedPost({ params }: Props) {
  const { slug } = await params;
  const post = await getPostBySlug(slug);
  if (!post || post.draft) notFound();
  return post;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  return postMetadata(await publishedPost(props), site);
}

export default async function Page(props: Props) {
  const post = await publishedPost(props);
  return (
    <article>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(postJsonLd(post, site)).replace(/</g, "\\u003c"),
        }}
      />
      <h1>{post.title}</h1>
      {/* Render the site's existing post body here. */}
    </article>
  );
}
```

Always escape `<` when embedding JSON-LD in HTML, as the Next.js guide recommends;
`JSON.stringify` alone does not prevent a `</script>` sequence in a post field.
Use a native `script` element. The helper returns data, not HTML.

`title` is the post title string, so existing parent layout title templates still
apply. Sites can override the returned `title` or merge `twitter.creator`, locale,
alternate languages, or other site-specific metadata. For example, retain
an existing `documentTitle(...)` policy by returning
`{ ...postMetadata(post, site), title: documentTitle(post.title) }`.
File-based OG image routes have higher precedence in Next; retain them when used.
Draft metadata includes `noindex, nofollow`, but the site must still exclude drafts
from public loaders, `generateStaticParams`, and page rendering.

### Sitemap and robots

```ts
// app/sitemap.ts
import type { MetadataRoute } from "next";
import { blogSitemap } from "blog-seo-kit/next";
import { site } from "@/lib/blog-seo";
import { getAllPosts } from "@/lib/posts";
import { staticPageEntries } from "@/lib/sitemap-pages";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return [...staticPageEntries, ...blogSitemap(await getAllPosts(), site)];
}
```

`blogSitemap` returns only post entries, omits drafts before resolving their URLs,
and sets `lastModified` to `updated ?? date` as the original ISO date string.
Metadata and JSON-LD use the same fallback. No helper reads the build clock.
Keep existing recorded edit dates: when adapting ericgrill.com, map
`postDateModified(slug, date)` into `updated` rather than discarding its content-date
registry. Preserve static page dates, index-page dates, priorities, change
frequencies and other working sitemap behavior in the site's wrapper.

```ts
// app/robots.ts
import type { MetadataRoute } from "next";
import { robotsConfig } from "blog-seo-kit/next";
import { site } from "@/lib/blog-seo";

export default function robots(): MetadataRoute.Robots {
  return {
    ...robotsConfig(site),
    // Preserve this site's existing exclusions; these are not kit defaults.
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/admin/"] },
  };
}
```

`robotsConfig` defaults to allowing `/` for all crawlers and points to
`${site.domain}/sitemap.xml` with exactly one joining slash. Its only required
input is `domain`. Override the returned rules or sitemap for existing exclusions,
base paths, or multiple sitemaps. Keep ericgrill.com's `/admin-login` exclusion too
when migrating that site. Static-export apps must mark metadata routes
`export const dynamic = "force-static"`.

### Verification

Before implementation, the bundled Next.js **16.4.6** docs were read in a local
PostForge site's `node_modules/next/dist/docs/`: `generate-metadata.md`,
`json-ld.md`, and the `robots.md` / `sitemap.md` metadata file conventions.
The implementation was also checked against ericgrill.com's metadata,
`components/JsonLd.tsx`, robots, sitemap and recorded content-date helpers.

```sh
npm run check
npm run test:package
NEXT_TEST_VERSION=15.5.28 npm run test:next
NEXT_TEST_VERSION=16.4.6 npm run test:next
npm run build && node examples/next-seo.mjs
```

The consumer test packs the package, installs it in a temporary App Router app,
typechecks and builds it, then inspects exported HTML, sitemap XML and robots text.
It checks canonical preservation, article dates, social metadata, both JSON-LD
nodes, and draft exclusion. The ordinary package test also imports the helpers
without installing Next, to catch accidental runtime framework imports.

The synthetic sample in `examples/next-seo.mjs` was submitted as an HTML JSON-LD
script to the [Schema.org validator](https://validator.schema.org/) on 2026-12-02.
It detected **2 items (BlogPosting and BreadcrumbList), 0 errors, 0 warnings**.
The response counts and sample SHA-256 are recorded in
`examples/next-seo.validation.json`.
To repeat, build and run the sample, then paste the JSON into the validator's
Code Snippet tab. This is vocabulary validation, not a guarantee of search ranking
or rich-result eligibility.

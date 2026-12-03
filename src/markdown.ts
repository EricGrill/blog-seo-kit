/** Links and images found in a Markdown/MDX post, with 1-based line numbers in the original file. */
export interface PostReference {
  kind: "link" | "image";
  url: string;
  line: number;
  /** Image alt text; `undefined` when the tag has no alt attribute. JSX expressions count as present. */
  alt?: string;
  /** True for HTML/JSX `<img>`/`<Image>` tags, where `alt=""` marks a decorative image. */
  html?: true;
}

/** Blank out text while keeping its length and newlines, so offsets still map to the right line. */
const blank = (text: string) => text.replace(/[^\n]/g, " ");

/** Replace the frontmatter, fenced code, inline code, and comments with blanks. */
export function proseOnly(source: string): string {
  let text = source.replace(/^﻿/, " ");
  text = text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, blank);
  // Fenced code blocks: ``` or ~~~, closed by the same fence (or the end of the file).
  text = text.replace(/^[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]{0,3}\1[ \t]*$|(?![\s\S]))/gm, blank);
  text = text.replace(/<!--[\s\S]*?-->/g, blank);
  text = text.replace(/\{\/\*[\s\S]*?\*\/\}/g, blank);
  // Inline code may wrap a line but never crosses a blank line.
  text = text.replace(/(`+)(?!`)(?:[^`\n]|\n(?![ \t]*\n))*?[^`\n]\1(?!`)/g, blank);
  return text;
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*["'\`]([^"'\`]*)["'\`]\\s*\\}|(\\{[^}]*\\}))`, "i").exec(tag);
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3] ?? match[4];
}

/** Extract inline, reference-style, and HTML/JSX links and images from a post. */
export function extractReferences(source: string): PostReference[] {
  const text = proseOnly(source);
  const lineStarts = [0];
  for (let index = 0; index < text.length; index++) if (text[index] === "\n") lineStarts.push(index + 1);
  const lineAt = (offset: number) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  const found: PostReference[] = [];
  const definitions = new Map<string, { url: string; line: number }>();

  for (const match of text.matchAll(/^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*<?([^\s>]+)>?/gm)) {
    definitions.set(match[1]!.trim().toLowerCase(), { url: match[2]!, line: lineAt(match.index) });
  }
  const definitionLines = new Set([...definitions.values()].map((definition) => definition.line));
  const imageDefinitions = new Set<string>();

  // Inline: [text](url "title") and ![alt](url "title"). Alt text may hold one level of nested brackets.
  for (const match of text.matchAll(/(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\(\s*(<[^>\n]*>|[^\s)]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g)) {
    const url = match[3]!.replace(/^<|>$/g, "");
    const line = lineAt(match.index);
    found.push(match[1] ? { kind: "image", url, line, alt: match[2]! } : { kind: "link", url, line });
  }
  // Reference style: ![alt][id], ![alt][], ![alt] and the link equivalents.
  for (const match of text.matchAll(/(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\](?:\[([^\]\n]*)\])?(?![(:])/g)) {
    const id = (match[3] || match[2]!).trim().toLowerCase();
    const definition = definitions.get(id);
    if (!definition) continue;
    const line = lineAt(match.index);
    if (match[1]) {
      imageDefinitions.add(id);
      found.push({ kind: "image", url: definition.url, line, alt: match[2]! });
    } else if (!definitionLines.has(line) || match[3] !== undefined) {
      found.push({ kind: "link", url: definition.url, line });
    }
  }
  // Definitions only used by links are reported at the definition, where the URL is written.
  for (const [id, definition] of definitions) {
    if (!imageDefinitions.has(id) && !found.some((ref) => ref.kind === "link" && ref.url === definition.url)) {
      found.push({ kind: "link", url: definition.url, line: definition.line });
    }
  }
  // HTML and JSX tags, which may span several lines.
  for (const match of text.matchAll(/<(img|Image|a)\b(?:[^>"'{]|"[^"]*"|'[^']*'|\{[^}]*\})*>/g)) {
    const tag = match[0];
    const line = lineAt(match.index);
    if (match[1] === "a") {
      const href = attribute(tag, "href");
      if (href !== undefined && !href.startsWith("{")) found.push({ kind: "link", url: href, line });
    } else {
      const src = attribute(tag, "src");
      if (src === undefined || src.startsWith("{")) continue; // imported or computed images are checked by the build
      found.push({ kind: "image", url: src, line, alt: attribute(tag, "alt"), html: true });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

/** 1-based line of a top-level frontmatter key, or 1 when it is not written. */
export function frontmatterLine(source: string, field: string): number {
  const key = field.replace(/^\[\d+\]\./, "").split(".")[0]!;
  const lines = source.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trimEnd() !== "---") return 1;
  for (let index = 1; index < lines.length && lines[index]!.trimEnd() !== "---"; index++) {
    if (new RegExp(`^["']?${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']?\\s*:`).test(lines[index]!)) return index + 1;
  }
  return 1;
}

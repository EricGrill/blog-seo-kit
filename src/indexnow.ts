import { readFile } from "node:fs/promises";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const MAX_URLS_PER_REQUEST = 10_000;

export class IndexNowUsageError extends Error {}

export interface IndexNowOptions {
  host: string;
  key: string;
  keyLocation: string;
  current: string;
  previous?: string;
}

export interface IndexNowRequestResult {
  count: number;
  status?: number;
  accepted: boolean;
  error?: string;
}

export interface IndexNowReport {
  ok: boolean;
  currentCount: number;
  previousCount: number;
  changedCount: number;
  acceptedCount: number;
  failedCount: number;
  requests: IndexNowRequestResult[];
}

interface Element {
  name: string;
  loc: boolean;
  text: string[];
}

function xmlError(message: string, position: number): never {
  throw new Error(`Malformed XML at character ${position}: ${message}`);
}

function decodeXml(text: string, position: number): string {
  let result = "";
  let offset = 0;
  while (offset < text.length) {
    const amp = text.indexOf("&", offset);
    if (amp < 0) {
      result += text.slice(offset);
      break;
    }
    result += text.slice(offset, amp);
    const end = text.indexOf(";", amp + 1);
    if (end < 0) xmlError("unterminated entity reference", position + amp);
    const entity = text.slice(amp + 1, end);
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", apos: "'", quot: '"' };
    if (entity in named) {
      result += named[entity];
    } else {
      const match = /^#(?:x([0-9A-Fa-f]+)|([0-9]+))$/.exec(entity);
      if (!match) xmlError(`unknown entity reference &${entity};`, position + amp);
      const point = Number.parseInt(match[1] ?? match[2]!, match[1] ? 16 : 10);
      if (point === 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) {
        xmlError("invalid numeric character reference", position + amp);
      }
      result += String.fromCodePoint(point);
    }
    offset = end + 1;
  }
  return result;
}

function markupEnd(xml: string, start: number): number {
  let quote = "";
  for (let i = start; i < xml.length; i++) {
    const char = xml[i]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return i;
    }
  }
  xmlError("unterminated tag", start);
}

function doctypeEnd(xml: string, start: number): number {
  let quote = "";
  let subsetDepth = 0;
  for (let i = start; i < xml.length; i++) {
    const char = xml[i]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "[") {
      subsetDepth++;
    } else if (char === "]") {
      subsetDepth--;
    } else if (char === ">" && subsetDepth === 0) {
      return i;
    }
  }
  xmlError("unterminated doctype", start);
}

function parseStartTag(raw: string, position: number): { name: string; selfClosing: boolean } {
  let body = raw;
  const selfClosing = /\/\s*$/.test(body);
  if (selfClosing) body = body.replace(/\/\s*$/, "");
  const nameMatch = /^([A-Za-z_][A-Za-z0-9_.:-]*)/.exec(body);
  if (!nameMatch) xmlError("invalid start tag", position);
  const name = nameMatch[1]!;
  let rest = body.slice(name.length);
  const attributes = new Set<string>();
  while (rest.trim()) {
    if (!/^\s/.test(rest)) xmlError("expected whitespace before attribute", position);
    rest = rest.replace(/^\s+/, "");
    const attribute = /^([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(["'])/.exec(rest);
    if (!attribute) xmlError("invalid attribute", position);
    const attributeName = attribute[1]!;
    if (attributes.has(attributeName)) xmlError(`duplicate attribute ${attributeName}`, position);
    attributes.add(attributeName);
    rest = rest.slice(attribute[0].length);
    const quote = attribute[2]!;
    const end = rest.indexOf(quote);
    if (end < 0) xmlError("unterminated attribute value", position);
    decodeXml(rest.slice(0, end), position);
    rest = rest.slice(end + 1);
  }
  return { name, selfClosing };
}

export function parseSitemapXml(xml: string): string[] {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(xml)) xmlError("forbidden control character", 0);
  const urls: string[] = [];
  const stack: Element[] = [];
  let cursor = 0;
  let rootSeen = false;
  let doctypeSeen = false;

  const text = (value: string, position: number) => {
    if (value.includes("]]>") ) xmlError("unexpected CDATA terminator", position);
    if (!stack.length) {
      if (value.trim()) xmlError("text outside the root element", position);
      return;
    }
    const element = stack[stack.length - 1]!;
    const decoded = decodeXml(value, position);
    if (element.loc) element.text.push(decoded);
  };
  const closeLoc = (element: Element, position: number) => {
    const value = element.text.join("").trim();
    if (!value) xmlError("empty loc element", position);
    urls.push(value);
  };

  while (cursor < xml.length) {
    const open = xml.indexOf("<", cursor);
    if (open < 0) {
      text(xml.slice(cursor), cursor);
      cursor = xml.length;
      break;
    }
    text(xml.slice(cursor, open), cursor);
    cursor = open;
    if (xml.startsWith("<!--", cursor)) {
      const end = xml.indexOf("-->", cursor + 4);
      if (end < 0) xmlError("unterminated comment", cursor);
      if (xml.slice(cursor + 4, end).includes("--")) xmlError("invalid double hyphen in comment", cursor);
      cursor = end + 3;
    } else if (xml.startsWith("<?", cursor)) {
      const end = xml.indexOf("?>", cursor + 2);
      if (end < 0) xmlError("unterminated processing instruction", cursor);
      cursor = end + 2;
    } else if (xml.startsWith("<![CDATA[", cursor)) {
      const end = xml.indexOf("]]>", cursor + 9);
      if (end < 0) xmlError("unterminated CDATA section", cursor);
      if (!stack.length) xmlError("CDATA outside the root element", cursor);
      const element = stack[stack.length - 1]!;
      if (element.loc) element.text.push(xml.slice(cursor + 9, end));
      cursor = end + 3;
    } else if (/^<!DOCTYPE\s/i.test(xml.slice(cursor))) {
      if (rootSeen || doctypeSeen) xmlError("doctype must precede the root element", cursor);
      const end = doctypeEnd(xml, cursor + 2);
      doctypeSeen = true;
      cursor = end + 1;
    } else if (xml.startsWith("</", cursor)) {
      const end = xml.indexOf(">", cursor + 2);
      if (end < 0) xmlError("unterminated end tag", cursor);
      const match = /^<\/([A-Za-z_][A-Za-z0-9_.:-]*)\s*>$/.exec(xml.slice(cursor, end + 1));
      if (!match) xmlError("invalid end tag", cursor);
      const element = stack.pop();
      if (!element || element.name !== match[1]) xmlError(`unexpected end tag ${match[1]}`, cursor);
      if (element.loc) closeLoc(element, cursor);
      cursor = end + 1;
    } else if (xml.startsWith("<!", cursor)) {
      xmlError("unsupported declaration", cursor);
    } else {
      const end = markupEnd(xml, cursor + 1);
      const tag = parseStartTag(xml.slice(cursor + 1, end), cursor);
      const parent = stack[stack.length - 1];
      if (parent?.loc) xmlError("loc must contain text only", cursor);
      if (!stack.length) {
        if (rootSeen) xmlError("multiple root elements", cursor);
        rootSeen = true;
      }
      const element: Element = { name: tag.name, loc: /(^|:)loc$/.test(tag.name), text: [] };
      if (tag.selfClosing) {
        if (element.loc) closeLoc(element, cursor);
      } else {
        stack.push(element);
      }
      cursor = end + 1;
    }
  }
  if (!rootSeen) xmlError("missing root element", 0);
  if (stack.length) xmlError(`unclosed element ${stack[stack.length - 1]!.name}`, cursor);
  return urls;
}

export function changedSitemapUrls(current: readonly string[], previous: readonly string[]): string[] {
  const old = new Set(previous);
  return [...new Set(current)].filter((url) => !old.has(url));
}

function absoluteHttpUrl(value: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} is not a valid absolute URL: ${value}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${label} must use http or https: ${value}`);
  }
  if (url.username || url.password) throw new Error(`${label} must not contain credentials: ${value}`);
  return url;
}

function normalizedHost(host: string): string {
  if (!host || /\s|[/?#@]/.test(host)) {
    throw new IndexNowUsageError("--host must be a hostname without a scheme or path");
  }
  try {
    return new URL(`https://${host}`).host;
  } catch {
    throw new IndexNowUsageError("--host must be a valid hostname");
  }
}

function validatedUrls(values: readonly string[], host: string, label: string): string[] {
  return [...new Set(values.map((value, index) => {
    const url = absoluteHttpUrl(value, `${label} loc ${index + 1}`);
    if (url.host !== host) throw new Error(`${label} loc ${index + 1} does not match host ${host}: ${value}`);
    return url.href;
  }))];
}

async function readSitemap(path: string, label: string, host: string): Promise<string[]> {
  let xml: string;
  try {
    xml = await readFile(path, "utf8");
  } catch (cause) {
    const error = cause as NodeJS.ErrnoException;
    throw new Error(`Cannot read ${label} sitemap ${path}: ${error.code ?? error.message}`);
  }
  try {
    return validatedUrls(parseSitemapXml(xml), host, label);
  } catch (cause) {
    throw new Error(`Invalid ${label} sitemap ${path}: ${(cause as Error).message}`);
  }
}

export async function runIndexNow(options: IndexNowOptions, fetcher: typeof fetch = fetch): Promise<IndexNowReport> {
  const host = normalizedHost(options.host);
  if (!options.key.trim()) throw new IndexNowUsageError("--key must not be blank");
  const keyLocation = absoluteHttpUrl(options.keyLocation, "--key-location");
  if (keyLocation.host !== host) throw new IndexNowUsageError("--key-location must match --host");
  const current = await readSitemap(options.current, "current", host);
  let previous: string[] = [];
  if (options.previous) {
    try {
      previous = await readSitemap(options.previous, "previous", host);
    } catch (cause) {
      const message = (cause as Error).message;
      if (!message.startsWith("Cannot read previous sitemap") || !message.includes("ENOENT")) throw cause;
    }
  }
  const changed = changedSitemapUrls(current, previous);
  const requests: IndexNowRequestResult[] = [];
  for (let offset = 0; offset < changed.length; offset += MAX_URLS_PER_REQUEST) {
    const urlList = changed.slice(offset, offset + MAX_URLS_PER_REQUEST);
    try {
      const response = await fetcher(INDEXNOW_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ host, key: options.key, keyLocation: options.keyLocation, urlList }),
      });
      requests.push({ count: urlList.length, status: response.status, accepted: response.status === 200 || response.status === 202 });
    } catch (cause) {
      requests.push({ count: urlList.length, accepted: false, error: (cause as Error).message });
    }
  }
  const acceptedCount = requests.filter((request) => request.accepted).reduce((sum, request) => sum + request.count, 0);
  const failedCount = changed.length - acceptedCount;
  return {
    ok: failedCount === 0,
    currentCount: current.length,
    previousCount: previous.length,
    changedCount: changed.length,
    acceptedCount,
    failedCount,
    requests,
  };
}

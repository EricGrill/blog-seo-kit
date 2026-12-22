import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  changedSitemapUrls, INDEXNOW_ENDPOINT, IndexNowUsageError, parseSitemapXml, runIndexNow, type IndexNowOptions,
} from "../src/indexnow.js";

const sitemap = (...urls: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${url}</loc></url>`).join("")}</urlset>`;

interface Payload {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}

function recorder(statuses: number[] = [200]) {
  const calls: { url: string; method?: string; contentType?: string; payload: Payload }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method,
      contentType: (init?.headers as Record<string, string>)["content-type"],
      payload: JSON.parse(String(init?.body)) as Payload,
    });
    return new Response(null, { status: statuses[calls.length - 1] ?? 200 });
  };
  return { calls, fetcher };
}

describe("IndexNow sitemap parsing", () => {
  it("extracts loc values and decodes normal XML entities", () => {
    const xml = sitemap("https://example.com/a?x=1&amp;y=2", "https://example.com/&#x62;&#99;", "https://example.com/&lt;tag&gt;");
    expect(parseSitemapXml(xml)).toEqual([
      "https://example.com/a?x=1&y=2", "https://example.com/bc", "https://example.com/<tag>",
    ]);
  });

  it("supports namespaces, attributes, comments and CDATA", () => {
    const xml = `<?xml version="1.0"?><sm:urlset xmlns:sm="urn:test"><!-- pages --><sm:url><sm:loc><![CDATA[https://example.com/a?x=1&y=2]]></sm:loc></sm:url></sm:urlset>`;
    expect(parseSitemapXml(xml)).toEqual(["https://example.com/a?x=1&y=2"]);
  });

  it("rejects malformed XML and unknown entities", () => {
    const invalid = [
      "", "<urlset><url></urlset>", "<urlset><loc>a</urlset>", "<urlset/><urlset/>",
      "<urlset><loc>https://example.com/?a=1&b=2</loc></urlset>",
      "<urlset><loc>https://example.com/&custom;</loc></urlset>",
      "<urlset><loc>https://example.com/<b></b></loc></urlset>",
      "<urlset><loc></loc></urlset>", "<urlset a='1' a='2'></urlset>",
    ];
    for (const xml of invalid) expect(() => parseSitemapXml(xml), xml).toThrow(/Malformed XML/);
  });

  it("diffs and deduplicates current URLs without changing either input", () => {
    const current = ["https://example.com/a", "https://example.com/a", "https://example.com/b"];
    const previous = ["https://example.com/b", "https://example.com/removed"];
    expect(changedSitemapUrls(current, previous)).toEqual(["https://example.com/a"]);
    expect(current).toHaveLength(3);
    expect(previous).toEqual(["https://example.com/b", "https://example.com/removed"]);
  });
});

describe("runIndexNow", () => {
  let dir: string;
  let options: IndexNowOptions;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "blog-seo-kit-indexnow-"));
    options = {
      host: "example.com", key: "secret-key", keyLocation: "https://example.com/secret-key.txt",
      current: join(dir, "current.xml"), previous: join(dir, "previous.xml"),
    };
  });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("treats a missing previous file as an initial full submission", async () => {
    await writeFile(options.current, sitemap("https://example.com/a", "https://example.com/b"));
    const { calls, fetcher } = recorder([202]);
    const report = await runIndexNow(options, fetcher);
    expect(report).toMatchObject({ ok: true, currentCount: 2, previousCount: 0, changedCount: 2, acceptedCount: 2, failedCount: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: INDEXNOW_ENDPOINT, method: "POST", contentType: "application/json",
      payload: { host: "example.com", key: "secret-key", keyLocation: "https://example.com/secret-key.txt", urlList: ["https://example.com/a", "https://example.com/b"] },
    });
  });

  it("submits only current URLs absent from previous and leaves previous unchanged", async () => {
    const previousXml = sitemap("https://example.com/b", "https://example.com/removed");
    await writeFile(options.current, sitemap("https://example.com/a", "https://example.com/b"));
    await writeFile(options.previous!, previousXml);
    const { calls, fetcher } = recorder();
    const report = await runIndexNow(options, fetcher);
    expect(report).toMatchObject({ ok: true, previousCount: 2, changedCount: 1 });
    expect(calls[0]!.payload.urlList).toEqual(["https://example.com/a"]);
    expect(await readFile(options.previous!, "utf8")).toBe(previousXml);
  });

  it("sends no request when there are no changed URLs", async () => {
    await writeFile(options.current, sitemap("https://example.com/a"));
    await writeFile(options.previous!, sitemap("https://example.com/a"));
    const { calls, fetcher } = recorder();
    const report = await runIndexNow(options, fetcher);
    expect(report).toMatchObject({ ok: true, changedCount: 0, acceptedCount: 0, failedCount: 0 });
    expect(calls).toHaveLength(0);
  });

  it("batches at most 10000 URLs and accepts both 200 and 202", async () => {
    const urls = Array.from({ length: 10_001 }, (_, index) => `https://example.com/posts/${index}`);
    await writeFile(options.current, sitemap(...urls));
    const { calls, fetcher } = recorder([200, 202]);
    const report = await runIndexNow({ ...options, previous: undefined }, fetcher);
    expect(report.ok).toBe(true);
    expect(calls.map((call) => call.payload.urlList.length)).toEqual([10_000, 1]);
    expect(calls[0]!.payload.urlList).toEqual(urls.slice(0, 10_000));
    expect(calls[1]!.payload.urlList).toEqual([urls[10_000]!]);
    expect(report.acceptedCount).toBe(10_001);
  });

  it("reports non-accepted HTTP statuses as failed URLs", async () => {
    await writeFile(options.current, sitemap("https://example.com/a"));
    for (const status of [201, 204, 400, 500]) {
      const { fetcher } = recorder([status]);
      const report = await runIndexNow({ ...options, previous: undefined }, fetcher);
      expect(report).toMatchObject({ ok: false, acceptedCount: 0, failedCount: 1 });
      expect(report.requests[0]).toEqual({ count: 1, status, accepted: false });
    }
  });

  it("reports network failures without throwing away the batch result", async () => {
    await writeFile(options.current, sitemap("https://example.com/a"));
    const fetcher: typeof fetch = async () => { throw new Error("connection refused"); };
    const report = await runIndexNow({ ...options, previous: undefined }, fetcher);
    expect(report).toMatchObject({ ok: false, failedCount: 1 });
    expect(report.requests).toEqual([{ count: 1, accepted: false, error: "connection refused" }]);
  });

  it("rejects a missing current sitemap and malformed previous XML", async () => {
    await expect(runIndexNow(options)).rejects.toThrow(/Cannot read current sitemap.*ENOENT/);
    await writeFile(options.current, sitemap("https://example.com/a"));
    await writeFile(options.previous!, "<urlset><loc>https://example.com/a</urlset>");
    await expect(runIndexNow(options)).rejects.toThrow(/Invalid previous sitemap.*Malformed XML/);
  });

  it("validates sitemap URLs and host consistency", async () => {
    for (const loc of ["relative/path", "ftp://example.com/a", "https://other.example/a"]) {
      await writeFile(options.current, sitemap(loc));
      await expect(runIndexNow(options)).rejects.toThrow(/Invalid current sitemap/);
    }
    await writeFile(options.current, sitemap("https://example.com/a"));
    await writeFile(options.previous!, sitemap("https://other.example/old"));
    await expect(runIndexNow(options)).rejects.toThrow(/previous loc 1 does not match host/);
  });

  it("validates host, key and key location before reading files", async () => {
    await expect(runIndexNow({ ...options, host: "https://example.com" })).rejects.toBeInstanceOf(IndexNowUsageError);
    await expect(runIndexNow({ ...options, key: " " })).rejects.toThrow("--key must not be blank");
    await expect(runIndexNow({ ...options, keyLocation: "https://other.example/key.txt" })).rejects.toThrow("--key-location must match --host");
  });
});

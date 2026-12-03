import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Pinned external tools. Change these together with the checksums, in a reviewed release. */
export const LYCHEE_VERSION = "0.24.2";
const LYCHEE_SHA256: Record<string, string> = {
  "x86_64-unknown-linux-gnu": "1f4e0ef7f6554a6ed33dd7ac144fb2e1bbed98598e7af973042fc5cd43951c9a",
  "aarch64-unknown-linux-gnu": "91a7bd65685da41b90ccb9bc867a3d649a7818042dae04ff405e55a25bddee4c",
  "aarch64-apple-darwin": "c9d3740ea2d891854d37116c9fba840f37b6e7c89d330e7db84ac333631c4977",
  "x86_64-apple-darwin": "887503a9cff667d322b8d0892b40bf49976eb9507af8483220a3706cdad55978",
};
/** blog-vale-kit commit whose `install-vale.sh` (Vale 3.27.0) and `install-base-styles.sh` are used. */
export const VALE_KIT_REPO = "https://github.com/EricGrill/blog-vale-kit.git";
export const VALE_KIT_COMMIT = "ad08b5b6e4e16e282d5a78f14ed6ce6931561b7b";

export class ToolError extends Error {}

export function cacheDir(explicit?: string): string {
  if (explicit) return explicit;
  if (process.env.BLOG_SEO_KIT_CACHE) return process.env.BLOG_SEO_KIT_CACHE;
  return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "blog-seo-kit");
}

function lycheeTarget(): string {
  const arch = process.arch === "x64" ? "x86_64" : process.arch === "arm64" ? "aarch64" : process.arch;
  const os = process.platform === "linux" ? "unknown-linux-gnu" : process.platform === "darwin" ? "apple-darwin" : process.platform;
  return `${arch}-${os}`;
}

/** Download the pinned lychee binary once, verify its SHA-256, and return its path. */
export async function installLychee(cache: string): Promise<string> {
  const target = lycheeTarget();
  const expected = LYCHEE_SHA256[target];
  if (!expected) throw new ToolError(`lychee ${LYCHEE_VERSION} has no pinned build for ${target}`);
  const dir = join(cache, `lychee-${LYCHEE_VERSION}-${target}`);
  const bin = join(dir, "lychee");
  if (existsSync(bin)) return bin;
  const asset = `lychee-${target}.tar.gz`;
  const url = `https://github.com/lycheeverse/lychee/releases/download/lychee-v${LYCHEE_VERSION}/${asset}`;
  const response = await fetch(url).catch((cause: unknown) => { throw new ToolError(`download ${url}: ${String(cause)}`); });
  if (!response.ok) throw new ToolError(`download ${url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected) throw new ToolError(`checksum mismatch for ${asset}: expected ${expected}, got ${actual}`);
  // Unpack beside the final directory and rename, so concurrent runs sharing a cache never see a partial binary.
  const staging = `${dir}.tmp-${randomUUID()}`;
  await mkdir(staging, { recursive: true });
  try {
    await writeFile(join(staging, asset), bytes);
    const untar = spawnSync("tar", ["-xzf", asset, "--strip-components=1", `lychee-${target}/lychee`], { cwd: staging, encoding: "utf8" });
    if (untar.status !== 0) throw new ToolError(`unpack ${asset}: ${untar.stderr || untar.error}`);
    await chmod(join(staging, "lychee"), 0o755);
    await rm(join(staging, asset));
    await rename(staging, dir).catch(async (cause: NodeJS.ErrnoException) => {
      if (!existsSync(bin)) throw cause; // another run won the race
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return bin;
}

function run(command: string, args: string[], cwd?: string) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new ToolError(`${command}: ${result.error.message}`);
  return result;
}

/** Fetch blog-vale-kit at the pinned commit (or use a local checkout) and install its pinned Vale. */
export async function installValeKit(cache: string, localKit?: string): Promise<{ kit: string; vale: string }> {
  let kit = localKit;
  if (!kit) {
    kit = join(cache, `blog-vale-kit-${VALE_KIT_COMMIT}`);
    if (!existsSync(join(kit, "scripts", "install-base-styles.sh"))) {
      const staging = `${kit}.tmp-${randomUUID()}`;
      try {
        for (const args of [["init", "-q", staging], ["-C", staging, "fetch", "-q", "--depth", "1", VALE_KIT_REPO, VALE_KIT_COMMIT],
          ["-C", staging, "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD"]]) {
          const result = run("git", args);
          if (result.status !== 0) throw new ToolError(`git ${args.join(" ")}: ${result.stderr.trim()}`);
        }
        await rename(staging, kit).catch((cause: NodeJS.ErrnoException) => { if (!existsSync(kit!)) throw cause; });
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    }
  }
  const tools = join(cache, "vale-bin");
  const result = run("bash", [join(kit, "scripts", "install-vale.sh"), tools]);
  if (result.status !== 0) throw new ToolError(`install-vale.sh: ${(result.stderr || result.stdout).trim()}`);
  return { kit, vale: join(tools, "vale") };
}

/** Copy blog-vale-kit's Base style and vocabulary into the site checkout, as the kit's own workflow does. */
export function installBaseStyles(kit: string, siteRoot: string): void {
  const result = run("bash", [join(kit, "scripts", "install-base-styles.sh"), siteRoot]);
  if (result.status !== 0) throw new ToolError(`install-base-styles.sh: ${(result.stderr || result.stdout).trim()}`);
}

export { run as runTool };

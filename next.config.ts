import type { NextConfig } from "next";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const e2eDist = process.env.HIKARI_E2E_DIST === "1";

function revision() {
  if (process.env.HIKARI_BUILD_REVISION) return process.env.HIKARI_BUILD_REVISION;
  if (existsSync(".git")) {
    try {
      return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { /* Source archives and minimal build images can omit git. */ }
  }
  return "unknown";
}
export const buildRevision = revision();
const nextConfig: NextConfig = {
  env: { HIKARI_BUILD_REVISION: buildRevision },
  reactStrictMode: true,
  devIndicators: false,
  // Keep repository-owned agent instructions unchanged during local development.
  agentRules: false,
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/optimized/v1/:asset*.webp",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    }];
  },
  async redirects() {
    return [{ source: "/showcase/:path*", destination: "/", permanent: true }];
  },
  ...(e2eDist ? {
    distDir: ".next-e2e",
    typescript: { tsconfigPath: "tsconfig.e2e.json" },
  } : {}),
};

export default nextConfig;

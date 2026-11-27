import type { NextConfig } from "next";
import path from "node:path";

// ../agent (@kitty/agent) is a sibling package imported as "file:../agent" and shipped as TypeScript source,
// so Next must be allowed to read outside web/ (turbopack.root) and transpile it.
const repoRoot = path.resolve(process.cwd(), "..");

const nextConfig: NextConfig = {
  transpilePackages: ["@kitty/agent"],
  // native / heavy deps used by the agent package must stay external on the server
  serverExternalPackages: ["sharp", "heic-convert", "@anthropic-ai/sdk", "firecrawl", "@contentauth/c2pa-node", "exifr"],
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
};

export default nextConfig;

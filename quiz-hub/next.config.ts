import type { NextConfig } from "next";

const basePath = process.env.NEXT_PUBLIC_QUIZ_HUB_BASE_PATH ?? "";
if (basePath && !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(basePath)) {
  throw new Error("NEXT_PUBLIC_QUIZ_HUB_BASE_PATH must start with / and have no trailing slash");
}

const config: NextConfig = {
  basePath,
  output: "standalone",
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  agentRules: false,
  serverExternalPackages: ["pg"],
  experimental: { cpus: 1 },
};

export default config;

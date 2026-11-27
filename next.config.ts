import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle, only when building the Docker image (see Dockerfile).
  output: process.env.NEXT_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  // Do not generate AGENTS.md in the repository root.
  agentRules: false,
};

export default nextConfig;

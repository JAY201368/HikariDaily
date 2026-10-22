import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep repository-owned agent instructions unchanged during local development.
  agentRules: false,
  poweredByHeader: false,
};

export default nextConfig;

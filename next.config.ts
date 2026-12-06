import type { NextConfig } from "next";

const devTurbopackMemoryLimit = Number.parseInt(
  process.env.CC_DEV_TURBOPACK_MEMORY_LIMIT_MB ?? "",
  10,
);

const nextConfig: NextConfig = {
  output: "standalone",

  typescript: {
    ignoreBuildErrors: false,
  },

  reactStrictMode: true,

  allowedDevOrigins: ["*.space-z.ai", "127.0.0.1", "localhost"],

  experimental: {
    ...(Number.isFinite(devTurbopackMemoryLimit)
      ? { turbopackMemoryLimit: devTurbopackMemoryLimit }
      : {}),
    turbopackFileSystemCacheForDev: true,
  },
};

export default nextConfig;

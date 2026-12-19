import type { NextConfig } from "next";

const devOrigin =
  process.env.NODE_ENV === "development"
    ? URL.parse(process.env.NEXT_PUBLIC_APP_BASE_URL ?? "")
    : null;
const devHostname = devOrigin?.hostname;

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  ...(process.env.PRISM_STANDALONE === "true" && { output: "standalone" }),
  reactCompiler: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "avatars.githubusercontent.com",
        port: "",
        pathname: "/**",
      },
    ],
  },
  allowedDevOrigins:
    devHostname && !devHostname.includes("*") ? [devHostname] : [],
};

export default nextConfig;

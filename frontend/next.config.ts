import type { NextConfig } from "next";

// The phone only talks to this server. API and image requests are passed to the
// Python backend on the same PC, so there is no address to configure.
const backend = process.env.WARDROBE_API_URL ?? "http://127.0.0.1:8765";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // For the setup program: a folder that runs by itself, without node_modules. See windows/build.ps1.
  ...(process.env.HEMLINE_SETUP_BUILD === "1" && {
    output: "standalone" as const,
    outputFileTracingExcludes: { "*": ["node_modules/sharp/**", "node_modules/@img/**", "node_modules/typescript/**"] },
  }),
  devIndicators: false,
  // Phones open the dev server by IP or Tailscale name rather than localhost.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*", "100.*.*.*", "*.ts.net", "*.local"],
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  experimental: {
    // A local model can take minutes to load and answer; the default limit is 30 seconds.
    proxyTimeout: 600_000,
    // Next cuts anything longer than 10 MB short, and detailed phone photos are larger. The backend takes 40 MB.
    proxyClientMaxBodySize: "48mb",
  },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${backend}/api/:path*` },
      { source: "/storage/:path*", destination: `${backend}/storage/:path*` },
    ];
  },
  async headers() {
    return [
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
      // Kept for a week, so a phone still has the icon when it's added to the Home Screen while the PC restarts.
      // A changed icon gets a new number in layout.tsx, manifest.ts and sw.js.
      { source: "/icons/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    // The panel simulation of the public site: a static page, apart from the app (docs/site-simulation.md).
    return [{ source: "/simulacao", destination: "/site/simulacao/index.html" }];
  },
  async headers() {
    return [
      {
        // The service workers that show notifications (tracking page, admin panel): always the latest
        // version, same-origin scripts only.
        source: "/:worker(tracking-sw|admin-sw).js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;

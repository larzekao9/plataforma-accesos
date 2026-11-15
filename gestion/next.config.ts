import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// React en desarrollo necesita eval() para las trazas; en producción NO se permite.
const scriptSrc = process.env.NODE_ENV === "production" ? "'self' 'unsafe-inline'" : "'self' 'unsafe-inline' 'unsafe-eval'";

const config: NextConfig = {
  // El monorepo comparte `contratos` como TypeScript fuente: Next debe compilarlo.
  transpilePackages: ["@plataforma/contratos"],
  turbopack: { root: fileURLToPath(new URL("..", import.meta.url)) },
  poweredByHeader: false,
  // Sin el círculo "N" de Next.js en las pantallas (solo aparece en desarrollo).
  devIndicators: false,
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Content-Security-Policy", value: `default-src 'self'; style-src 'self' 'unsafe-inline'; script-src ${scriptSrc}; frame-ancestors 'none'` },
      ],
    }];
  },
};
export default config;

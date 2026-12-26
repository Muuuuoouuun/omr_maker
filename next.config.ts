import { contentSecurityPolicy } from "./src/lib/contentSecurityPolicy";

const isProduction = process.env.NODE_ENV === "production";

const baselineSecurityHeaders = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  {
    key: "Content-Security-Policy",
    value: contentSecurityPolicy(process.env),
  },
];

// Next.js Server Action ids change between builds. A student can keep a solve
// page open for 80+ minutes while Vercel promotes a newer deployment, so tag
// each build and let Next.js hard-reload on version skew before it posts an old
// action id. Vercel's raw id starts with the prefix reserved from custom ids.
const deploymentId = process.env.VERCEL_DEPLOYMENT_ID
  ?.replace(/^dpl_/, "")
  .slice(0, 32);
const isDesktopRuntime = process.env.OMR_DESKTOP_RUNTIME === "1";

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.OMR_ISOLATED_E2E === "1" ? { distDir: ".next-e2e" } : {}),
  poweredByHeader: false,
  // The diagnosis renderer needs the native canvas and PDF.js's relative Node worker.
  serverExternalPackages: ["@napi-rs/canvas", "pdfjs-dist"],
  outputFileTracingIncludes: {
    "/teacher/attempt/*": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdfjs-dist/cmaps/**/*",
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
    ],
  },
  // The development toolbar owns the first tab stop inside a shadow-root
  // portal. Keep local/E2E keyboard order representative of the production UI.
  devIndicators: false,
  ...(deploymentId ? { deploymentId } : {}),
  ...(isDesktopRuntime
    ? {
        images: {
          // Electron serves from a read-only ASAR, so retain optimization without
          // attempting to create `.next/cache/images` inside the archive.
          maximumDiskCacheSize: 0,
        },
      }
    : {}),
  turbopack: {
    root: process.cwd(),
    resolveAlias: {
      // The modern PDF.js build calls brand-new built-ins such as
      // Map.prototype.getOrInsertComputed and crashes the solve/create pages on
      // browsers without them (e.g. Chromium 141, older iOS/Android WebViews).
      // The legacy build ships core-js polyfills. An exact-key alias rewrites
      // react-pdf's internal `import * as pdfjs from 'pdfjs-dist'` as well;
      // subpaths (`pdfjs-dist/legacy/...`) and server bundles are untouched.
      // Keep public/*.worker.min.mjs on the same legacy build (src/lib/pdfjsRuntime.ts).
      "pdfjs-dist": { browser: "pdfjs-dist/legacy/build/pdf.mjs" },
    },
  },
  allowedDevOrigins: ["127.0.0.1"],
  experimental: {
    serverActions: {
      // PDF bytes use browser-to-storage signed uploads. Keep only enough room
      // for the largest legal action payload (10 MiB handwriting JSON) plus
      // React Action serialization overhead.
      bodySizeLimit: "12mb",
    },
  },
  async headers() {
    const globalHeaders = [
      ...baselineSecurityHeaders,
      ...(isProduction
        ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
        : []),
    ];

    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
      {
        // Baseline security headers for every route. The teacher console and
        // student solve pages authenticate with signed session cookies, so
        // block framing (clickjacking against force-finish/delete/distribute
        // buttons), MIME sniffing, unsafe base/object/form targets, and Referer
        // leakage of exam ids. Page responses receive a request-specific
        // script nonce in src/proxy.ts; other resources retain the baseline.
        source: "/:path*",
        headers: globalHeaders,
      },
    ];
  },
};

export default nextConfig;

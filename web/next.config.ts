import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  ...(process.env.WHYBOARD_DESKTOP_BUILD === "1" ? {
    output: "standalone",
    env: { NEXT_PUBLIC_WHYBOARD_DESKTOP: "1" },
    redirects: async () => [{ source: "/", destination: "/learn", permanent: false }],
    // The macOS application bundle must remain byte-for-byte unchanged after signing.
    experimental: { isrFlushToDisk: false },
  } : {}),
  outputFileTracingIncludes: {
    "/api/material/recognize": ["./scripts/recognize_pdf.py", "./scripts/recognize_pdf.swift"],
    "/api/material/markdown": ["./scripts/material_markdown.py"],
  },
};
export default config;

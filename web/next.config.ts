import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  outputFileTracingIncludes: { "/api/material/recognize": ["./scripts/recognize_pdf.py", "./scripts/recognize_pdf.swift"] },
};
export default config;

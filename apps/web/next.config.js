/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Lets a second local dev server run from the same folder without sharing build output.
  distDir: process.env.NEXT_DIST_DIR || '.next',
};

module.exports = nextConfig;

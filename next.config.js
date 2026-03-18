/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep the library build separate — Next.js only handles the test app
  typescript: {
    // Library types are checked by `npm run lint`, not Next.js
    ignoreBuildErrors: false,
  },
  experimental: {
    serverComponentsExternalPackages: ['@google/genai'],
  },
};

module.exports = nextConfig;

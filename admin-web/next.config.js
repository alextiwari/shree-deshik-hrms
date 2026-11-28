/** @type {import('next').NextConfig} */
const API = process.env.API_INTERNAL_URL || 'http://localhost:4000';
module.exports = {
  reactStrictMode: true,
  output: 'standalone',
  experimental: { externalDir: true },
  async rewrites() { return [{ source: '/api/v1/:path*', destination: `${API}/api/v1/:path*` }]; },
};

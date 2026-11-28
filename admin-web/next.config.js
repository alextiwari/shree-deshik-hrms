/** Static export: the same build is served by Nginx/NestJS for the web dashboard and bundled into the Tauri Windows app. */
module.exports = { output: 'export', trailingSlash: true, images: { unoptimized: true }, reactStrictMode: true, eslint: { ignoreDuringBuilds: true } };

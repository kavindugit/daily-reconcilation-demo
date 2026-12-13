/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['pg', 'sharp'],
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      {
        source: '/uploads/:path*',
        destination: '/api/uploads/:path*',
      },
    ];
  },
};

export default nextConfig;

import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  env: {
    // Compiled into the browser bundle and `/api/deployment` alike, so a tab can tell that the
    // server has moved on (lib/deployment). Vercel sets it; empty elsewhere, which turns the check off.
    NEXT_PUBLIC_DEPLOYMENT_ID: process.env.VERCEL_DEPLOYMENT_ID ?? '',
  },
};

export default nextConfig;

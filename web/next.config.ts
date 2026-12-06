import path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  output: 'export',
  trailingSlash: true,
  turbopack: {
    root: __dirname,
  },
};

export default nextConfig;


/*
// next.config.ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/my-backend/:path*", // 前端呼叫這個路徑時
        destination: "http://localhost:3001/:path*", // 自動幫你秘密轉發到真正的後端
      },
    ];
  },
};
export default nextConfig;
*/
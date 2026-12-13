/**
 * 文件作用：定义逐光日刊的根文档结构、中文语言、站点元数据和视口配置。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 将各页面渲染为根布局的子内容。
 * - 下游依赖：globals.css 提供站点全局样式。
 */

import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content" };

export const metadata: Metadata = {
  title: "逐光日刊 · HikariDaily",
  description: "为风光、人像与街拍提供当天的天气、太阳时段与摄影建议。",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body className="static">{children}{process.env.NODE_ENV === "development" && <script src="https://mcp.figma.com/mcp/html-to-design/capture.js" async />}</body>
    </html>
  );
}

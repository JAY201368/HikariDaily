import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "逐光日刊 · HikariDaily",
  description: "为摄影师准备的天气简报。正式应用开发中，尚未接入天气数据。",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}

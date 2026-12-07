import type { Metadata, Viewport } from "next";
import { Noto_Sans_JP } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

const notoSansJp = Noto_Sans_JP({
  variable: "--font-noto-sans-jp",
  subsets: ["latin"],
  display: "swap",
  // 日本語の字形は unicode-range ごとに分割して配信されるため、先読みはしない
  preload: false,
});

export const metadata: Metadata = {
  title: {
    template: "%s | 統合生産管理システム",
    default: "統合生産管理システム",
  },
  description: "株式会社東和精密工業 統合生産管理システム（Integrated Manufacturing Management System）",
  applicationName: "統合生産管理システム",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0f2440",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className={`${notoSansJp.variable} h-full antialiased`}>
      <body className="min-h-full">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

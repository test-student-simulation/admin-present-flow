import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "発表進行",
  description: "授業の発表順と進行状況を共有するアプリ",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}

import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

import localFont from "next/font/local";
import { ReactNode } from "react";
import { SessionProvider } from "next-auth/react";
import { auth } from "@/auth";

const harmonyOSSans = localFont({
  src: [
    {
      path: "../public/fonts/HarmonyOS_SansSC_Regular.ttf",
      weight: "400",
      style: "normal",
    },
    {
      path: "../public/fonts/HarmonyOS_SansSC_Medium.ttf",
      weight: "500",
      style: "normal",
    },
    {
      path: "../public/fonts/HarmonyOS_SansSC_Semibold.ttf",
      weight: "600",
      style: "normal",
    },
    {
      path: "../public/fonts/HarmonyOS_SansSC_Bold.ttf",
      weight: "700",
      style: "normal",
    },
    {
      path: "../public/fonts/HarmonyOS_SansSC_Black.ttf",
      weight: "900",
      style: "normal",
    },
  ],
  variable: "--font-harmony-os",
  display: "swap",
});

export const metadata: Metadata = {
  title: "BookWise",
  description: "BookWise 是一个大学图书馆图书借阅管理系统。",
};

const RootLayout = async ({ children }: { children: ReactNode }) => {
  const session = await auth();

  return (
    <html lang="zh-CN">
      <SessionProvider session={session}>
        <body
          className={`${harmonyOSSans.className} ${harmonyOSSans.variable} font-harmony-os antialiased`}
        >
          {children}

          <Toaster />
        </body>
      </SessionProvider>
    </html>
  );
};

export default RootLayout;

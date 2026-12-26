import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppShell } from "@/components/layout/AppShell";
import { GlobalCaptureModals } from "@/components/layout/GlobalCaptureModals";

export const metadata: Metadata = {
  title: "Swole Goal — AI Fitness Tracker",
  description:
    "Personal AI-assisted fitness app: photo macro tracking, hydration logging, Gemini lifting plans, and GE body composition scale sync.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Swole Goal",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.png", sizes: "64x64", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#09090b",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('swole-goal-theme')||'dark';var r=t==='system'?(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):t;var root=document.documentElement;root.classList.remove('light','dark');root.classList.add(r);root.style.colorScheme=r;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',r==='light'?'#f4f4f6':'#09090b');}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="antialiased bg-zinc-950 text-zinc-100">
        <AppShell captureOverlay={<GlobalCaptureModals />}>{children}</AppShell>
      </body>
    </html>
  );
}

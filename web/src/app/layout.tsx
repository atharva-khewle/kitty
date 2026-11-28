import { AppRouterCacheProvider } from "@mui/material-nextjs/v16-appRouter";
import InitColorSchemeScript from "@mui/material/InitColorSchemeScript";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Header } from "@/components/header";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: "Kitty: AI-checked club treasury",
  description: "Club reimbursements: an AI agent checks every receipt, Solana enforces the rules, anyone can audit the payouts.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0A0A0B" },
    { media: "(prefers-color-scheme: light)", color: "#FAF7EF" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh bg-bg text-fg">
        {/* Applies the stored (or default dark) scheme to <html> before first paint: no light flash. */}
        <InitColorSchemeScript attribute="class" defaultMode="dark" />
        <AppRouterCacheProvider options={{ enableCssLayer: true }}>
          <Providers>
            <Header />
            <main className="mx-auto w-full max-w-6xl px-4 py-8">{children}</main>
            <footer className="mx-auto max-w-6xl px-4 pb-10 pt-4 text-xs text-muted">
              Solana test cluster · no real money · anything simulated is labelled &quot;simulated&quot;
            </footer>
          </Providers>
        </AppRouterCacheProvider>
      </body>
    </html>
  );
}

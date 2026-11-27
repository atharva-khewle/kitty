import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Header } from "@/components/header";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: "Kitty: AI-checked club treasury",
  description:
    "Reimbursements for student clubs, Superteam chapters and small DAOs. An AI agent checks every receipt, Solana enforces the rules, and sponsors can audit every payout.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh bg-bg text-fg">
        <Providers>
          <Header />
          <main className="mx-auto w-full max-w-6xl px-4 py-8">{children}</main>
          <footer className="mx-auto max-w-6xl px-4 pb-10 pt-4 text-xs text-muted">
            Kitty runs on a Solana test cluster. No real money moves. Anything simulated is labelled &quot;simulated&quot;.
          </footer>
        </Providers>
      </body>
    </html>
  );
}

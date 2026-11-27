"use client";

import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { KittyWalletProvider } from "@/lib/wallet/context";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <KittyWalletProvider>
      {children}
      <Toaster position="bottom-right" richColors closeButton />
    </KittyWalletProvider>
  );
}

"use client";

import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider, useColorScheme } from "@mui/material/styles";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { KittyWalletProvider } from "@/lib/wallet/context";
import { theme } from "@/theme/theme";

function ThemedToaster() {
  const { mode, systemMode } = useColorScheme();
  const resolved = (mode === "system" ? systemMode : mode) ?? "dark";
  return <Toaster position="bottom-right" richColors closeButton theme={resolved} />;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider theme={theme} defaultMode="dark" disableTransitionOnChange>
      <CssBaseline enableColorScheme />
      <KittyWalletProvider>
        {children}
        <ThemedToaster />
      </KittyWalletProvider>
    </ThemeProvider>
  );
}

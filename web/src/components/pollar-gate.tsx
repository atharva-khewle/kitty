"use client";

import dynamic from "next/dynamic";
import { POLLAR_KEY_PRESENT } from "@/lib/pollar";
import { Badge } from "./ui";
import type { PollarIdentity } from "./pollar-section";

export type { PollarIdentity };

// client-only: the Pollar SDK is loaded lazily and never rendered on the server
const PollarSection = dynamic(() => import("./pollar-section"), {
  ssr: false,
  loading: () => <p className="text-sm text-muted">Loading Pollar…</p>,
});

/** Pollar login, or an honest "not configured" message when NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY is absent. */
export function PollarGate({ onChange }: { onChange: (v: PollarIdentity | null) => void }) {
  if (!POLLAR_KEY_PRESENT) {
    return (
      <div className="space-y-2">
        <Badge tone="neutral">Pollar not configured</Badge>
        <p className="text-xs text-muted">
          Email sign-in with a managed wallet needs a Pollar app key. Set <code className="font-mono">NEXT_PUBLIC_POLLAR_PUBLISHABLE_KEY</code> (a test-mode key) to enable it. Nothing is simulated here.
        </p>
      </div>
    );
  }
  return <PollarSection onChange={onChange} />;
}

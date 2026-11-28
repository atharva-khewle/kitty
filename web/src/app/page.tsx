"use client";

import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { ArrowRight, Bot, FileCheck2, Landmark } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useAppConfig, useStats } from "@/lib/api";
import { formatUsdc } from "@/lib/usdc";

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <Paper variant="outlined" sx={{ px: 2.5, py: 2, borderRadius: "16px", bgcolor: "background.paper" }}>
      <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.6 }}>
        {label}
      </Typography>
      <Typography sx={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums" }}>
        {value ?? <Skeleton width={72} />}
      </Typography>
    </Paper>
  );
}

function Pillar({ icon, title, line }: { icon: ReactNode; title: string; line: string }) {
  return (
    <Stack direction="row" spacing={1.75} sx={{ alignItems: "flex-start" }}>
      <Box sx={{ display: "grid", placeItems: "center", width: 40, height: 40, flexShrink: 0, borderRadius: "10px", border: 1, borderColor: "divider", color: "var(--gold)" }}>
        {icon}
      </Box>
      <Box>
        <Typography sx={{ fontWeight: 650 }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary">
          {line}
        </Typography>
      </Box>
    </Stack>
  );
}

export default function Landing() {
  const stats = useStats();
  const cfg = useAppConfig();
  const demoId = stats?.featuredClubId ?? cfg?.demoClubId ?? null;

  return (
    <Stack spacing={{ xs: 6, sm: 8 }}>
      <Box className="hero-glow" sx={{ mx: -2, px: 2, pt: { xs: 7, sm: 11 }, pb: { xs: 2, sm: 4 }, textAlign: "center", borderRadius: "28px" }}>
        <Typography component="h1" variant="h1" sx={{ fontSize: { xs: 40, sm: 64 }, maxWidth: 820, mx: "auto" }}>
          Club money, checked by AI,{" "}
          <Box component="span" className="gold-text">
            enforced by Solana.
          </Box>
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 2.5, fontSize: { xs: 17, sm: 19 } }}>
          Receipts in. Rules on-chain. Every payout provable.
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mt: 4.5, justifyContent: "center", alignItems: "center" }}>
          <Button component={Link} href="/clubs/new" variant="contained" size="large" endIcon={<ArrowRight size={18} />}>
            Create a club
          </Button>
          <Button
            component={Link}
            href={demoId ? `/c/${demoId}/proof` : "#"}
            variant="outlined"
            size="large"
            disabled={!demoId}
            sx={{ borderColor: "divider", color: "text.primary" }}
          >
            See live proof
          </Button>
        </Stack>
      </Box>

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" } }}>
        <Stat label="Clubs" value={stats ? String(stats.clubs) : null} />
        <Stat label="Claims" value={stats ? String(stats.claims) : null} />
        <Stat label="USDC paid" value={stats ? formatUsdc(stats.paidMinor) : null} />
        <Stat label="Risky caught" value={stats ? String(stats.flaggedCount) : null} />
      </Box>

      <Box sx={{ display: "grid", gap: { xs: 3, md: 4 }, gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" }, pb: 2 }}>
        <Pillar icon={<Bot size={20} />} title="AI reads every receipt" line="Code decides. The AI never pays alone." />
        <Pillar icon={<Landmark size={20} />} title="Solana enforces the rules" line="Limits, budgets and approvals live on-chain." />
        <Pillar icon={<FileCheck2 size={20} />} title="Anyone can audit" line="Every payout has a public, verifiable proof." />
      </Box>
    </Stack>
  );
}

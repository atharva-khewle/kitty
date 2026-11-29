"use client";

import AppBar from "@mui/material/AppBar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import Toolbar from "@mui/material/Toolbar";
import Tooltip from "@mui/material/Tooltip";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppConfig, useStats } from "@/lib/api";
import { useKittyWallet } from "@/lib/wallet/context";
import { ThemeToggle } from "./theme-toggle";
import { WalletMenu } from "./wallet-menu";

/** What is live and what is simulated, in three words or fewer each (details on hover). */
export function ModeBadges() {
  const cfg = useAppConfig();
  if (!cfg) return null;
  const chips: { label: string; tip: string; color: "success" | "warning" }[] = [];
  if (cfg.store === "memory") chips.push({ label: "demo data", tip: "No Supabase env vars: data lives in server memory and resets on restart.", color: "warning" });
  if (cfg.chain === "simulated") chips.push({ label: "chain simulated", tip: "Program id, USDC mint or agent key missing: chain steps are simulated and labelled.", color: "warning" });
  else chips.push({ label: cfg.cluster, tip: `Live chain. RPC ${cfg.rpcUrl}`, color: "success" });
  if (cfg.agent === "mock") chips.push({ label: "mock AI", tip: "No Anthropic/Firecrawl keys: receipt reading is simulated by the agent's mock extractor.", color: "warning" });
  return (
    <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
      {chips.map((c) => (
        <Tooltip key={c.label} title={c.tip}>
          <Chip size="small" variant="outlined" color={c.color} label={c.label} />
        </Tooltip>
      ))}
    </Stack>
  );
}

const navSx = { color: "text.secondary", px: 1.25, "&:hover": { color: "text.primary", bgcolor: "transparent" } } as const;
const activeNavSx = {
  ...navSx,
  color: "text.primary",
  fontWeight: 600,
  borderBottom: 2,
  borderColor: "primary.main",
  borderRadius: 0,
} as const;

export function Header() {
  const stats = useStats();
  const cfg = useAppConfig();
  const demoId = stats?.featuredClubId ?? cfg?.demoClubId ?? null;
  const wallet = useKittyWallet();
  const path = usePathname() ?? "";
  // Proof, Create, Market and My payouts match their own routes; any other club page counts as Dashboard.
  const active = path.startsWith("/clubs/new")
    ? "create"
    : /^\/c\/[^/]+\/proof/.test(path)
      ? "proof"
      : path.startsWith("/c/")
        ? "dashboard"
        : path.startsWith("/market")
          ? "market"
          : path.startsWith("/me")
            ? "me"
            : null;
  const sx = (key: string) => (active === key ? activeNavSx : navSx);
  return (
    <AppBar position="sticky" sx={{ borderBottom: 1, borderColor: "divider", backdropFilter: "blur(12px)", bgcolor: "color-mix(in oklab, var(--bg) 82%, transparent)" }}>
      <Toolbar sx={{ maxWidth: 1152, width: "100%", mx: "auto", px: { xs: 2 }, gap: 2, minHeight: { xs: 64 } }}>
        <Box component={Link} href="/" sx={{ display: "flex", alignItems: "center", gap: 1.25, color: "text.primary", textDecoration: "none" }}>
          <Box component="img" src="/kitty-icon.png" alt="" sx={{ width: 30, height: 30, borderRadius: "8px" }} />
          <Box component="span" sx={{ fontWeight: 700, fontSize: 18, letterSpacing: "-0.02em" }}>
            Kitty
          </Box>
        </Box>
        <Stack direction="row" component="nav" sx={{ display: { xs: "none", sm: "flex" }, ml: 1 }}>
          <Button component={Link} href="/clubs/new" size="small" sx={sx("create")} aria-current={active === "create" ? "page" : undefined}>
            Create
          </Button>
          {demoId ? (
            <Button component={Link} href={`/c/${demoId}`} size="small" sx={sx("dashboard")} aria-current={active === "dashboard" ? "page" : undefined}>
              Dashboard
            </Button>
          ) : null}
          {demoId ? (
            <Button component={Link} href={`/c/${demoId}/proof`} size="small" sx={sx("proof")} aria-current={active === "proof" ? "page" : undefined}>
              Proof
            </Button>
          ) : null}
          <Button component={Link} href="/market" size="small" sx={sx("market")} aria-current={active === "market" ? "page" : undefined}>
            Market
          </Button>
          {wallet.address ? (
            <Button component={Link} href="/me" size="small" sx={sx("me")} aria-current={active === "me" ? "page" : undefined}>
              My payouts
            </Button>
          ) : null}
        </Stack>
        <Box sx={{ flex: 1 }} />
        <Box sx={{ display: { xs: "none", lg: "block" } }}>
          <ModeBadges />
        </Box>
        <WalletMenu />
        <ThemeToggle />
      </Toolbar>
      <Box sx={{ display: { xs: "block", lg: "none" }, borderTop: 1, borderColor: "divider", px: 2, py: 0.75 }}>
        <ModeBadges />
      </Box>
    </AppBar>
  );
}

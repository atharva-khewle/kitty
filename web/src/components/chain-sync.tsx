"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useApi } from "@/lib/api";
import { explorerTx, shortAddr } from "@/lib/explorer";
import type { DriftItem, ReconcileReport, UnrepairableItem } from "@/server/reconcile";
import { Badge, Button, Card, CardBody, CardHeader } from "./ui";

const KIND_LABEL: Record<string, string> = {
  approval_missing: "Approval missing",
  payout_missing: "Payout not recorded",
  rejection_missing: "Rejection missing",
  status_drift: "Status differs",
  orphan_on_chain: "On chain only",
  missing_on_chain: "Not on chain",
  unreadable: "Could not verify",
  vault_mismatch: "Vault differs",
};

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 5) return "just now";
  if (s < 90) return `${s}s ago`;
  return `${Math.round(s / 60)} min ago`;
}

/**
 * "Chain sync": the chain is the source of truth. Shows when this club's records were last compared with it, whether they
 * agree, and (for staff) a button that repairs any drift through the app's normal decision path.
 */
export function ChainSync({ clubId, staff, refreshKey, onSynced }: { clubId: string; staff: boolean; refreshKey?: string; onSynced?: () => void }) {
  const api = useApi();
  const [report, setReport] = useState<ReconcileReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // re-check when the dashboard's numbers change (a decision landed), and once a minute otherwise
  useEffect(() => {
    let off = false;
    const pull = () =>
      api
        .get<ReconcileReport>(`/api/clubs/${clubId}/reconcile`)
        .then((r) => {
          if (off) return;
          setReport(r);
          setError(null);
        })
        .catch((e) => {
          if (!off) setError(e instanceof Error ? e.message : "Could not check the chain");
        });
    void pull();
    const p = setInterval(() => void pull(), 60_000);
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      off = true;
      clearInterval(p);
      clearInterval(t);
    };
  }, [api, clubId, refreshKey]);

  async function syncNow() {
    setBusy(true);
    try {
      const r = await api.post<ReconcileReport>(`/api/clubs/${clubId}/reconcile`, {});
      setReport(r);
      setNow(Date.now());
      if (r.throttled) toast.message("Synced a moment ago. Showing that result.");
      else if (r.repaired.length) toast.success(`Chain sync repaired ${r.repaired.length} record${r.repaired.length === 1 ? "" : "s"}`);
      else if (r.inSync) toast.success("Already in sync with the chain");
      else toast.warning("Some differences can't be repaired automatically");
      if (r.repaired.length) onSynced?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setBusy(false);
    }
  }

  const drift: (DriftItem | UnrepairableItem)[] = report ? [...report.drift, ...report.unrepairable] : [];
  const healed = Boolean(report && report.repaired.length > 0 && report.unrepairable.length === 0 && report.repaired.length >= report.drift.length);
  const simulated = report ? !report.live : false;

  return (
    <Card>
      <CardHeader
        title="Chain sync"
        subtitle={
          report ? (
            simulated ? (
              "Simulated club: nothing on chain to compare with."
            ) : (
              <>Checked {ago(report.checkedAt, now)} against the chain · {report.claimsChecked} claim{report.claimsChecked === 1 ? "" : "s"}</>
            )
          ) : (
            "Comparing with the chain…"
          )
        }
        action={report && !simulated ? report.inSync || healed ? <Badge tone="ok">In sync</Badge> : <Badge tone="warn">{drift.length} difference{drift.length === 1 ? "" : "s"}</Badge> : undefined}
      />
      <CardBody className="space-y-3">
        {error && !report ? <p className="text-sm text-bad">{error}</p> : null}
        {report && !simulated && !(report.inSync || healed) ? (
          <ul className="max-h-56 space-y-2 overflow-y-auto text-sm">
            {drift.map((d, i) => (
              <li key={i} className="rounded-lg border border-border p-2">
                <p className="font-medium">{KIND_LABEL[d.kind] ?? d.kind}</p>
                <p className="text-xs text-muted">{d.detail}</p>
                {"txSig" in d && d.txSig ? (
                  <a className="text-xs text-primary underline" href={explorerTx(d.txSig)} target="_blank" rel="noreferrer">
                    tx {shortAddr(d.txSig, 6)}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {report && report.repaired.length ? <p className="text-xs text-muted">Last sync repaired {report.repaired.length} record{report.repaired.length === 1 ? "" : "s"} from the chain.</p> : null}
        {report?.vault && !simulated ? <p className="text-xs text-muted">Vault on chain: {report.vault.chain} · recorded: {report.vault.expected} (base units)</p> : null}
        {staff && !simulated ? (
          <Button size="sm" variant="secondary" className="w-full" onClick={syncNow} loading={busy}>
            <RefreshCw className="size-4" aria-hidden /> Sync now
          </Button>
        ) : null}
        {!staff && report && !simulated ? <p className="text-xs text-muted">The chain is the source of truth; the admin or an approver can sync this club.</p> : null}
      </CardBody>
    </Card>
  );
}

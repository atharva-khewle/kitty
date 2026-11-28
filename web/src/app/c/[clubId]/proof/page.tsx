import { connection } from "next/server";
import { loadSponsorView } from "@/server/sponsor-view";
import { getStore } from "@/server/store";
import { ProofView } from "./proof-view";

/**
 * Public proof of spend. The page itself is a server component only so the sponsor section (public data) is already in
 * the first HTML; everything interactive (live claims, Verify) lives in ProofView and keeps polling as before.
 */
export default async function ProofPage({ params }: { params: Promise<{ clubId: string }> }) {
  await connection();
  const { clubId } = await params;
  const initialSponsors = await loadSponsorView(getStore(), clubId).catch(() => null);
  return <ProofView clubId={clubId} initialSponsors={initialSponsors} />;
}

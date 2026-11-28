/** Read a period-close transaction back from the chain: the app stores what the chain says, never what the client claims. */
import { readCloseTx, type CloseTxInfo, type LooseTx } from "@/lib/ledger-close";
import { HttpError } from "./http";
import { serverRpc } from "./solana";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function readCloseTransaction(sig: string): Promise<CloseTxInfo> {
  const rpc = serverRpc();
  let tx: LooseTx | null = null;
  try {
    for (let i = 0; i < 6 && !tx; i++) {
      tx = (await rpc.getTransaction(sig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send()) as unknown as LooseTx | null;
      if (!tx) await sleep(400);
    }
  } catch (e) {
    throw new HttpError(502, `Could not read the close transaction from the cluster (${e instanceof Error ? e.message : "RPC error"}).`);
  }
  if (!tx) throw new HttpError(409, "The close transaction was not found on the cluster.");
  return readCloseTx(tx);
}

/**
 * Isomorphic "sign, then send via our own RPC" helper.
 * Wallets only SIGN (works on localnet where Phantom & co. cannot send); the app submits the
 * transaction itself and polls for confirmation, so no websocket subscription is required.
 */
import {
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { RPC_URL } from "./config";

export function createRpc(url: string = RPC_URL) {
  return createSolanaRpc(url);
}
export type Rpc = ReturnType<typeof createRpc>;

export interface SendResult {
  signature: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sendInstructions(opts: {
  rpc: Rpc;
  payer: TransactionSigner;
  instructions: Instruction[];
  /** called with each phase so the UI can show progress */
  onPhase?: (phase: "signing" | "sending" | "confirming") => void;
  timeoutMs?: number;
}): Promise<SendResult> {
  const { rpc, payer, instructions, onPhase } = opts;
  const { value: latestBlockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();

  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );

  onPhase?.("signing");
  const signed = await signTransactionMessageWithSigners(message);
  const signature = getSignatureFromTransaction(signed);

  onPhase?.("sending");
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
      maxRetries: 3n,
    })
    .send();

  onPhase?.("confirming");
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  while (Date.now() < deadline) {
    const { value } = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send();
    const st = value[0];
    if (st) {
      if (st.err) throw new Error(`Transaction failed on-chain: ${JSON.stringify(st.err, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") return { signature };
    }
    await sleep(700);
  }
  throw new Error("Timed out waiting for confirmation. The transaction may still land; check the explorer.");
}

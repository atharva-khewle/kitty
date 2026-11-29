import { AccountRole, address, type Address, type Instruction, type TransactionSigner } from "@solana/kit";
import { findVaultPda, programAddress, TOKEN_PROGRAM } from "./kitty-program";
import { createRpc, sendInstructions } from "./tx";

// `settle_deal(amount: u64, deal_id: [u8; 16])` (agent market). Hand-built from the IDL: the generated client predates it.
const SETTLE_DEAL_DISCRIMINATOR = Uint8Array.of(28, 10, 168, 174, 203, 149, 134, 54);

/** First 16 bytes of the bid UUID: the deal id that goes into the on-chain DealSettled event. */
export function dealIdBytes(bidId: string): Uint8Array {
  const hex = bidId.replace(/-/g, "");
  return Uint8Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

export async function settleDealInstruction(a: {
  authority: TransactionSigner;
  club: string;
  counterparty: string;
  mint: string;
  amountMinor: number;
  bidId: string;
  programId?: string;
}): Promise<Instruction> {
  const club = address(a.club);
  const counterparty = address(a.counterparty);
  const [vault, counterpartyVault] = await Promise.all([findVaultPda(club, a.programId), findVaultPda(counterparty, a.programId)]);
  const data = new Uint8Array(8 + 8 + 16);
  data.set(SETTLE_DEAL_DISCRIMINATOR, 0);
  new DataView(data.buffer).setBigUint64(8, BigInt(a.amountMinor), true);
  data.set(dealIdBytes(a.bidId), 16);
  const meta = (addr: Address, writable: boolean) => ({ address: addr, role: writable ? AccountRole.WRITABLE : AccountRole.READONLY });
  return {
    programAddress: programAddress(a.programId),
    accounts: [
      { address: a.authority.address, role: AccountRole.READONLY_SIGNER, signer: a.authority },
      meta(club, true),
      meta(counterparty, true),
      meta(address(a.mint), false),
      meta(vault, true),
      meta(counterpartyVault, true),
      meta(TOKEN_PROGRAM, false),
    ],
    data,
  } as unknown as Instruction;
}

/** Pay a deal vault -> vault on chain. The signer is the agent (up to the club's auto-pay limit) or one of its approvers. */
export async function settleDealOnchain(a: Parameters<typeof settleDealInstruction>[0] & { rpcUrl?: string }): Promise<string> {
  const ix = await settleDealInstruction(a);
  return (await sendInstructions({ rpc: createRpc(a.rpcUrl), payer: a.authority, instructions: [ix] })).signature;
}

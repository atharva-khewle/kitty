import { fail, json, readJson, route, str } from "@/server/http";
import { compileClubPolicy } from "@/server/pipeline";

export const runtime = "nodejs";
export const maxDuration = 60;

/** "AI writes the rules, Solana enforces them": plain English -> structured policy the wizard pre-fills. */
export const POST = route(async (req: Request) => {
  const { body } = await readJson<{ text?: string }>(req);
  const text = str(body.text, "text", { max: 4000 }).trim();
  if (text.length < 8) return fail(400, "Describe your policy in a sentence or two.");
  return json({ policy: await compileClubPolicy(text) });
});

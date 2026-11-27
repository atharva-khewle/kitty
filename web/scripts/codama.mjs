// Renders idl/kitty.json (repo root, produced by `anchor build`) into web/src/generated/kitty with Codama.
//   npm run codama
//
// Until the IDL exists the app uses the hand-written wrapper in src/lib/kitty-program.ts, whose function
// names (getInitClubInstructionAsync, getSubmitClaimInstructionAsync, ...) mirror the generated builders.
// To switch: run this script, then re-export the generated builders from src/lib/kitty-program.ts.
import { createFromRoot } from "codama";
import { rootNodeFromAnchor } from "@codama/nodes-from-anchor";
import { renderVisitor } from "@codama/renderers-js";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..");
const idlPath = process.env.KITTY_IDL ?? path.resolve(webRoot, "..", "idl", "kitty.json");
const outDir = path.resolve(webRoot, "src", "generated", "kitty");

if (!existsSync(idlPath)) {
  console.error(`IDL not found at ${idlPath}.\nBuild the program first (anchor build) and copy target/idl/kitty.json to idl/kitty.json, or set KITTY_IDL=<path>.`);
  process.exit(1);
}

const idl = JSON.parse(readFileSync(idlPath, "utf8"));
const codama = createFromRoot(rootNodeFromAnchor(idl));

// formatting is optional (needs prettier); skip it so the script has no extra requirements
await codama.accept(renderVisitor(outDir, { formatCode: false, deleteFolderBeforeRendering: true }));
console.log(`Rendered ${idl.metadata?.name ?? idl.name ?? "kitty"} client to ${path.relative(process.cwd(), outDir)}`);

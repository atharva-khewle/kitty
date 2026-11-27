// Renders anchor/target/idl/kitty.json into anchor/src/client/js/generated with Codama's programmatic API.
// `codama run js` (the template's `npm run codama:js`) cannot load its config on Windows (absolute path is not a
// file:// URL), so `npm run kitty:idl` calls this instead. Same renderer options as anchor/codama.mjs.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootNodeFromAnchor } from '@codama/nodes-from-anchor'
import { renderVisitor } from '@codama/renderers-js'
import { visit } from '@codama/visitors-core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const idlPath = resolve(root, 'anchor/target/idl/kitty.json')
if (!existsSync(idlPath)) {
  console.error(`No IDL at ${idlPath}. Run: npm run kitty:idl`)
  process.exit(1)
}
const idl = JSON.parse(readFileSync(idlPath, 'utf8'))
const out = resolve(root, 'anchor/src/client/js')
await visit(
  rootNodeFromAnchor(idl),
  renderVisitor(out, {
    generatedFolder: 'generated',
    kitImportStrategy: 'rootOnly',
    syncPackageJson: false,
    formatCode: false,
    deleteFolderBeforeRendering: true,
  }),
)
console.log(`Rendered ${idl.metadata?.name ?? 'kitty'} client to ${out}`)

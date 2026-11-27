// Copies the Kitty program IDL (written by the Anchor build to <repo>/idl/kitty.json) into the template's
// codama location and regenerates the TypeScript client (anchor/src/client/js/generated).
//   npm run kitty:idl
// Rendering uses scripts/codama-kitty.mjs (Codama's programmatic API) because the template's
// `codama run js` CLI cannot load its config file on Windows.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(root, '../idl/kitty.json')
const target = resolve(root, 'anchor/target/idl/kitty.json')

if (!existsSync(source)) {
  console.error(`No IDL at ${source}. Build the Anchor program first (it writes idl/kitty.json).`)
  process.exit(1)
}
mkdirSync(dirname(target), { recursive: true })
copyFileSync(source, target)
console.log(`Copied ${source} -> ${target}`)

// anchor/codama.mjs prefers target/idl/kitty.json when it exists; point the package entry at it too.
writeFileSync(
  resolve(root, 'anchor/src/index.ts'),
  `// Exports for the Kitty Anchor program: its IDL and the Codama-generated client (npm run kitty:idl).
import KittyIDL from '../target/idl/kitty.json'

export { KittyIDL }

export * from './client/js'
`,
)

const run = spawnSync(process.execPath, [resolve(root, 'scripts/codama-kitty.mjs')], { cwd: root, stdio: 'inherit' })
process.exit(run.status ?? 1)

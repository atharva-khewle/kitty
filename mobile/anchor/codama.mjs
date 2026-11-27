import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The template ships a hello_world IDL. Once `npm run kitty:idl` has copied the Kitty program's IDL
// (idl/kitty.json at the repo root) here, Codama generates the Kitty client instead.
const kittyIdl = fileURLToPath(new URL('./target/idl/kitty.json', import.meta.url))

export default {
  idl: existsSync(kittyIdl) ? 'target/idl/kitty.json' : 'target/idl/hello_world.json',
  scripts: {
    js: {
      from: '@codama/renderers-js',
      args: [
        'anchor/src/client/js',
        { generatedFolder: 'generated', kitImportStrategy: 'rootOnly', syncPackageJson: false },
      ],
    },
  },
}

/**
 * Produces fixtures/cafe-bill-c2pa-signed-synthetic.jpg: a copy of the synthetic cafe bill
 * carrying a REAL, cryptographically valid C2PA manifest that claims "created by an AI
 * generator" (IPTC trainedAlgorithmicMedia). The generator name, signer and certificates are
 * all SYNTHETIC: the signer is a throwaway test CA (not on any trust list), so a real
 * validator reports "signer untrusted" while the claim signature and hashes verify.
 *
 * It exists so tests and the demo exercise the native @contentauth/c2pa-node path without
 * needing a real AI-generated image. The throwaway keys are NOT committed; they live in
 * agent/.tmp/c2pa-keys (gitignored). To recreate them (needs openssl):
 *
 *   mkdir -p .tmp/c2pa-keys && cd .tmp/c2pa-keys
 *   openssl ecparam -name prime256v1 -genkey -noout -out ca.key
 *   openssl req -x509 -new -key ca.key -days 30 -sha256 -subj "/CN=Kitty SYNTHETIC Test CA/O=SYNTHETIC TEST ONLY" \
 *     -addext "basicConstraints=critical,CA:true" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.pem
 *   openssl ecparam -name prime256v1 -genkey -noout -out leaf.sec1.key
 *   openssl pkcs8 -topk8 -nocrypt -in leaf.sec1.key -out leaf.key
 *   openssl req -new -key leaf.key -subj "/CN=Kitty SYNTHETIC Test Signer/O=SYNTHETIC TEST ONLY" -out leaf.csr
 *   printf "basicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=emailProtection\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n" > ext.cnf
 *   openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -sha256 -extfile ext.cnf -out leaf.pem
 *   cat leaf.pem ca.pem > chain.pem
 *   (on Git Bash for Windows prefix the openssl commands with MSYS_NO_PATHCONV=1)
 *
 * Usage: npx tsx scripts/make-c2pa-fixture.ts
 */
import { Builder, LocalSigner } from '@contentauth/c2pa-node';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '../src/hashing';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const keys = join(root, '.tmp', 'c2pa-keys');
const chain = readFileSync(join(keys, 'chain.pem'));
const key = readFileSync(join(keys, 'leaf.key'));
const input = readFileSync(join(root, 'fixtures', 'cafe-bill.jpg'));

const GENERATOR = 'SYNTHETIC-TEST GPT-image-like generator';
const builder = await Builder.withJsonAsync({
  claim_generator_info: [{ name: GENERATOR, version: '0.0.1' }],
  title: 'cafe-bill.jpg',
  format: 'image/jpeg',
  assertions: [
    {
      label: 'c2pa.actions',
      data: {
        actions: [
          {
            action: 'c2pa.created',
            digitalSourceType: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
            softwareAgent: { name: GENERATOR },
          },
        ],
      },
    },
  ],
} as never);

const signer = LocalSigner.newSigner(chain, key, 'es256');
const out = { buffer: null as Buffer | null };
builder.sign(signer, { buffer: input, mimeType: 'image/jpeg' }, out as never);
const signed = (out as { buffer: Buffer }).buffer;
const name = 'cafe-bill-c2pa-signed-synthetic.jpg';
writeFileSync(join(root, 'fixtures', name), signed);

const manifestPath = join(root, 'fixtures', 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { files: Record<string, unknown> };
manifest.files[name] = {
  sha256: sha256Hex(signed),
  bytes: signed.length,
  expectation:
    'flag: AI_GENERATED_IMAGE. REAL C2PA manifest signed by a throwaway SYNTHETIC test CA (claim signature valid, signer untrusted)',
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote fixtures/${name} (${signed.length} bytes)`);

# Fixtures (all SYNTHETIC)

Everything in this folder is invented for tests and demos. No real merchant, receipt, GSTIN, invoice number or person is depicted. Each image carries a "SYNTHETIC TEST RECEIPT" footer. The GSTINs are structurally valid (correct mod-36 check character) but do not identify any real business.

| File | What it is | Expected pipeline outcome (with the default test policy: `alcohol` blocked, Food category) |
|---|---|---|
| `cafe-bill.jpg` | Indian cafe bill, GSTIN, CGST + SGST lines: 420 + 21 = 441.00 INR | approve (claim about $4.90) |
| `pizza-order.jpg` | US pizza order, items 40.47 + 8% tax = 43.71 but the printed total is 48.71 (deliberate $5.00 error) | flag: `ARITHMETIC_MISMATCH` |
| `bar-bill.jpg` | Indian bar bill with "Craft Beer Pint" x3, correct arithmetic, valid GSTIN | flag: `BLOCKED_KEYWORD` (beer) |
| `cafe-bill-synthetic-c2pa-ai.jpg` | The cafe bill with a hand-built, UNSIGNED, C2PA-like JUMBF marker claiming an AI generator (not a valid manifest; found by the byte-scan fallback) | flag: `AI_GENERATED_IMAGE`, "manifest detected, signature not validated" |
| `cafe-bill-c2pa-signed-synthetic.jpg` | The cafe bill with a REAL C2PA manifest (AI-generated claim) signed by a throwaway SYNTHETIC test CA; claim signature valid, signer on no trust list | flag: `AI_GENERATED_IMAGE`, "signed content credentials verified" |

`expected/*.json` holds the extraction a perfect reader would return for each receipt (this is also what mock mode returns, with dates relative to "now"). `manifest.json` lists SHA-256 and the expectation for each file.

## Regenerating

```
npm run fixtures                  # receipts + the unsigned marker; dates = today minus N days
npm run fixtures -- 2026-11-28    # pretend today is this date
npx tsx scripts/make-c2pa-fixture.ts   # the signed manifest; needs throwaway keys in .tmp/c2pa-keys (see the script header)
```

The receipt dates are printed on the images, so regenerate before a live demo if more than `dateWindowDays` have passed, or the date-window check will (correctly) flag them as stale. Re-run the C2PA script after `npm run fixtures`, because it signs a copy of `cafe-bill.jpg`.

## Using them

```
npm run smoke                                   # cafe-bill.jpg, real providers if keys exist
npm run smoke -- fixtures/pizza-order.jpg --amount 43.70
npm run smoke -- fixtures/bar-bill.jpg --amount 18
```

In mock mode the mock extractor picks the expected extraction by file name (`cafe`, `pizza`, `bar`), so upload one of these files to see each outcome.

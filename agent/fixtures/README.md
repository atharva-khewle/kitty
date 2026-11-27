# Fixtures (all SYNTHETIC)

Everything in this folder is invented for tests and demos. No real merchant, receipt, GSTIN, invoice number or person is depicted. Each image carries a "SYNTHETIC TEST RECEIPT" footer. The GSTINs are structurally valid (correct mod-36 check character) but do not identify any real business.

| File | What it is | Expected pipeline outcome (with the default test policy: `alcohol` blocked, Food category) |
|---|---|---|
| `cafe-bill.jpg` | Indian cafe bill, GSTIN, CGST + SGST lines: 420 + 21 = 441.00 INR | approve (claim about $4.90) |
| `pizza-order.jpg` | US pizza order, items 40.47 + 8% tax = 43.71 but the printed total is 48.71 (deliberate $5.00 error) | flag: `ARITHMETIC_MISMATCH` |
| `bar-bill.jpg` | Indian bar bill with "Craft Beer Pint" x3, correct arithmetic, valid GSTIN | flag: `BLOCKED_KEYWORD` (beer) |
| `cafe-bill-synthetic-c2pa-ai.jpg` | The cafe bill with a hand-built, UNSIGNED, C2PA-like JUMBF marker claiming an AI generator (not a valid manifest; found by the byte-scan fallback) | flag: `AI_GENERATED_IMAGE`, "manifest detected, signature not validated" |
| `cafe-bill-c2pa-signed-synthetic.jpg` | The cafe bill with a REAL C2PA manifest (AI-generated claim) signed by a throwaway SYNTHETIC test CA; claim signature valid, signer on no trust list | flag: `AI_GENERATED_IMAGE`, "signed content credentials verified" |
| `print-shop.jpg` | Demo set: copy-shop bill, INR 800 + 18% GST = 944.00 (about $10.67), valid GSTIN | approve |
| `cab-ride.jpg` | Demo set: airport cab, INR 1,300 + 5% GST = 1,365.00 (about $15.42), valid GSTIN | approve |
| `venue-invoice.jpg` | Demo set: co-working hall hire, INR 9,900 + 18% GST = 11,682.00 (about $132) | approve; a 120 USDC claim is above the auto-pay limit, so it waits for approvers |
| `dinner-bill.jpg`, `dinner-bill-synthetic-c2pa-ai.jpg` | Demo set: team dinner, INR 2,700 + 5% GST = 2,835.00 (about $32); the second is a copy with an unsigned synthetic AI marker | approve / flag: `AI_GENERATED_IMAGE` |
| `snack-box.jpg` | Demo set: snack bar, INR 580 + 5% GST = 609.00 (about $6.88), valid GSTIN. NOT used by the demo reset: kept clean so you can file it live | approve |

`expected/*.json` holds the extraction a perfect reader would return for each receipt (this is also what mock mode returns, with dates relative to "now"). `manifest.json` lists SHA-256 and the expectation for each file.

## Regenerating

```
npm run fixtures                  # receipts + the unsigned marker; dates = today minus N days
npm run fixtures -- 2026-11-28    # pretend today is this date
npm run fixtures -- --only=print-shop,cab-ride   # render only these specs, leave every other file alone
npx tsx scripts/make-c2pa-fixture.ts   # the signed manifest; needs throwaway keys in .tmp/c2pa-keys (see the script header)
```

The receipt dates are printed on the images, so regenerate before a live demo if more than `dateWindowDays` have passed, or the date-window check will (correctly) flag them as stale. Re-run the C2PA script after `npm run fixtures`, because it signs a copy of `cafe-bill.jpg`.

Receipts rendered from one template look alike to the 64-bit perceptual hash (dHash threshold 6 bits), so the demo-set specs and `bar-bill` carry a `photo` frame in `src/mockData.ts` (shifted and slightly tilted on the desk, like a photo from another angle). With the frames, every pair of demo receipts is more than 20 bits apart, so filing several of them never raises `PERCEPTUAL_DUPLICATE`. `cafe-bill` and `pizza-order` keep their original unframed look.

## Using them

```
npm run smoke                                   # cafe-bill.jpg, real providers if keys exist
npm run smoke -- fixtures/pizza-order.jpg --amount 43.70
npm run smoke -- fixtures/bar-bill.jpg --amount 18
```

In mock mode the mock extractor picks the expected extraction by file name (the fixture id, or a keyword such as `cafe`, `pizza`, `bar`, `print`, `cab`, `venue`, `dinner`), so upload one of these files to see each outcome. The web app additionally honours a `~token` in the file name (mock mode only): it is appended to the invoice number, so the same fixture can be filed many times with different fingerprints (used by the demo reset and the e2e).

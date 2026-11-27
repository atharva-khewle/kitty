import { AI_GENERATOR_PATTERN, EDITING_SOFTWARE_PATTERN } from '../provenance';
import { safeText } from '../text';
import type { Reason } from '../types';
import { outcome, reason, type CheckContext, type CheckOutcome } from './types';

/**
 * Provenance shield (extension, CONTRACT §7).
 *  - C2PA / IPTC says AI-generated           -> AI_GENERATED_IMAGE (block)
 *  - editing software in C2PA / EXIF / PDF   -> EDITING_SOFTWARE   (warn)
 *  - photo with no camera metadata           -> NO_CAMERA_EXIF     (info; screenshots and chat apps strip it)
 * It only raises flags. A clean result never clears a claim.
 */
export function provenanceCheck(ctx: CheckContext): CheckOutcome {
  const p = ctx.provenance;
  if (!p) return outcome('provenance', 'skip');

  const reasons: Reason[] = [];
  const caveat = p.c2pa.validated
    ? ' (signed content credentials verified; signer trust list not checked)'
    : ' (manifest detected, signature not validated)';

  const aiByC2pa = p.c2pa.present && p.c2pa.aiGenerated;
  const aiByExifSoftware = !!p.exif.software && AI_GENERATOR_PATTERN.test(p.exif.software);
  if (aiByC2pa) {
    reasons.push(
      reason(
        'AI_GENERATED_IMAGE',
        'block',
        `Content credentials say this image was created by AI${p.c2pa.generator ? ` (${safeText(p.c2pa.generator, 60)})` : ''}${caveat}. AI-generated images are not accepted as receipts.`,
      ),
    );
  } else if (p.aiMetadataMarker) {
    reasons.push(
      reason('AI_GENERATED_IMAGE', 'block', `Image metadata marks it as AI-generated: ${safeText(p.aiMetadataMarker, 80)}.`),
    );
  } else if (aiByExifSoftware) {
    reasons.push(
      reason('AI_GENERATED_IMAGE', 'block', `Image metadata names an AI image tool: ${safeText(p.exif.software, 60)}.`),
    );
  }

  const editor =
    (p.c2pa.present && p.c2pa.generator && EDITING_SOFTWARE_PATTERN.test(p.c2pa.generator) ? p.c2pa.generator : undefined) ??
    (p.exif.software && EDITING_SOFTWARE_PATTERN.test(p.exif.software) ? p.exif.software : undefined);
  if (editor && reasons.length === 0) {
    reasons.push(
      reason(
        'EDITING_SOFTWARE',
        'warn',
        `The file was saved by editing software (${safeText(editor, 60)}), so the receipt may have been altered.`,
      ),
    );
  }

  const isPhoto = p.container !== undefined && p.container !== 'pdf';
  if (isPhoto && !p.exif.make && !p.exif.model && reasons.length === 0) {
    reasons.push(
      reason('NO_CAMERA_EXIF', 'info', 'No camera make/model metadata (screenshots and messaging apps strip it; weak signal on its own).'),
    );
  }

  const failed = reasons.some((r) => r.severity !== 'info');
  return outcome('provenance', failed ? 'fail' : 'pass', reasons);
}

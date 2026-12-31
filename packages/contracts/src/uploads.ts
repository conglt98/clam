import { z } from "zod";
import { ATTACHMENT_MAX_BYTES } from "./shared.ts";

/**
 * Chunked uploads. Through the public domain every request crosses Cloudflare, which answers 524 when the origin has not
 * replied within 100 s and refuses bodies above 100 MB; one request carrying a whole video over a slow uplink hits both.
 * A file larger than one part is staged instead: `POST /uploads` opens a staged upload, each part is `PUT` at its offset
 * (a failed part is sent again alone), then the usual upload route (`projectUpload`, `sharedAttachmentUpload`,
 * `browserUpload`) gets `?staged=<id>` and no body, and takes the assembled file over.
 */

/** Size of one part: small enough to finish within Cloudflare's 100 s on a ~45 KB/s uplink. */
export const UPLOAD_PART_BYTES = 4 * 1024 * 1024;

export const CreateStagedUploadBody = z.object({ size: z.number().int().min(0).max(ATTACHMENT_MAX_BYTES) });
export type CreateStagedUploadBody = z.infer<typeof CreateStagedUploadBody>;

export const StagedUpload = z.object({
	id: z.string(),
	/** Total bytes announced at creation. */
	size: z.number().int(),
	/** Bytes stored so far; the next part must start here. */
	received: z.number().int(),
	/** Largest part the server accepts. */
	partBytes: z.number().int(),
});
export type StagedUpload = z.infer<typeof StagedUpload>;

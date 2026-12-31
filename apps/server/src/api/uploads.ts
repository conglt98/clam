import { CreateStagedUploadBody, UPLOAD_PART_BYTES, routes, type StagedUpload } from "@clam/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RoutePluginOptions } from "../context.ts";
import { rawBodyScope } from "../http/raw-body.ts";

const IdParams = z.object({ id: z.string().min(1) });
const PartQuery = z.object({ offset: z.coerce.number().int().min(0) });

/** Chunked uploads (see `@clam/contracts` uploads.ts): open, send parts, cancel. The upload routes take the finished file over with `?staged=<id>`. */
export default async function uploadRoutes(app: FastifyInstance, { ctx }: RoutePluginOptions): Promise<void> {
	app.post(routes.uploads, async (req, reply) => {
		const staged: StagedUpload = await ctx.uploads.create(CreateStagedUploadBody.parse(req.body).size);
		return reply.status(201).send(staged);
	});
	app.delete(routes.upload(":id"), async (req, reply) => {
		await ctx.uploads.discard(IdParams.parse(req.params).id);
		return reply.status(204).send();
	});
	// Parts arrive as raw bytes in their own scope (no JSON parsing, streamed to disk, never buffered).
	await app.register(async (parts) => {
		rawBodyScope(parts);
		parts.put(routes.upload(":id"), { bodyLimit: UPLOAD_PART_BYTES }, async (req): Promise<StagedUpload> =>
			ctx.uploads.append(IdParams.parse(req.params).id, PartQuery.parse(req.query).offset, req.body, req.headers["content-length"]),
		);
	});
}

import { type StagedUpload, UPLOAD_PART_BYTES, i18nMsg } from "@clam/contracts";
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, mkdirSync, rmSync } from "node:fs";
import { constants, copyFile, rename, rm, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ApiError } from "../http/errors.ts";
import { bodyStream, limitBytes } from "./file-writes.ts";

/** A staged upload nobody has touched for this long is abandoned (the tab was closed mid-upload) and removed. */
const ABANDONED_MS = 6 * 60 * 60 * 1000;
const ID = /^[0-9a-f]{24}$/;

interface Entry {
	file: string;
	size: number;
	received: number;
	/** A part is being written: a second one for the same upload is refused instead of interleaving bytes. */
	busy: boolean;
	touchedAt: number;
}

/**
 * Chunked uploads (see `@clam/contracts` uploads.ts): parts are appended, in order, to one file per upload under
 * `<dataDir>/upload-parts`; once complete, the upload route that names it (`?staged=<id>`) takes the file over. The index is
 * in memory, so the folder is emptied at start: an upload interrupted by a restart is sent again from the beginning.
 */
export class UploadStaging {
	readonly #dir: string;
	readonly #entries = new Map<string, Entry>();

	constructor(dir: string) {
		rmSync(dir, { recursive: true, force: true });
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		this.#dir = dir;
	}

	async create(size: number): Promise<StagedUpload> {
		await this.#sweep();
		const id = randomBytes(12).toString("hex");
		const file = path.join(this.#dir, `${id}.part`);
		await writeFile(file, "", { mode: 0o600, flag: "wx" });
		const entry: Entry = { file, size, received: 0, busy: false, touchedAt: Date.now() };
		this.#entries.set(id, entry);
		return view(id, entry);
	}

	/** Append the part starting at `offset`. A part cut off midway is rolled back, so the same part can simply be sent again. */
	async append(id: string, offset: number, body: unknown, contentLength: string | undefined): Promise<StagedUpload> {
		const entry = this.#entry(id);
		if (entry.busy) throw new ApiError(409, "upload_busy", i18nMsg("Another part of this upload is still arriving"));
		if (offset !== entry.received) {
			throw new ApiError(409, "upload_offset", i18nMsg("This upload has {received} bytes; send the part that starts there", { received: entry.received }), { received: entry.received });
		}
		const room = Math.min(UPLOAD_PART_BYTES, entry.size - entry.received);
		const declared = contentLength !== undefined && /^\d{1,16}$/.test(contentLength) ? Number(contentLength) : null;
		if (declared !== null && declared > room) throw new ApiError(413, "payload_too_large", i18nMsg("The part is larger than the {bytes} bytes left to send", { bytes: room }));
		entry.busy = true;
		let written = 0;
		const meter = new Transform({
			transform(chunk: Buffer, _encoding, callback) {
				written += chunk.length;
				callback(null, chunk);
			},
		});
		try {
			await pipeline(bodyStream(body), limitBytes(room), meter, createWriteStream(entry.file, { flags: "a" }));
			entry.received += written;
		} catch (error) {
			await truncate(entry.file, entry.received).catch(() => {});
			throw error;
		} finally {
			entry.busy = false;
			entry.touchedAt = Date.now();
		}
		return view(id, entry);
	}

	async discard(id: string): Promise<void> {
		const entry = this.#entries.get(id);
		if (!entry || entry.busy) return;
		this.#entries.delete(id);
		await rm(entry.file, { force: true });
	}

	/** Move the finished file to `dest` (which must not exist). Returns its size. */
	async moveTo(id: string, dest: string): Promise<number> {
		const entry = this.#take(id);
		try {
			await rename(entry.file, dest);
		} catch (error) {
			// The project lives on another volume than the data folder.
			if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
			await copyFile(entry.file, dest, constants.COPYFILE_EXCL);
		} finally {
			await rm(entry.file, { force: true });
		}
		return entry.size;
	}

	/** Hand the finished file to `consume` as a request-like body stream; the file is removed afterwards, whatever happens. */
	async read<T>(id: string, consume: (body: Readable, size: number) => Promise<T>): Promise<T> {
		const entry = this.#take(id);
		const body = createReadStream(entry.file);
		try {
			return await consume(body, entry.size);
		} finally {
			body.destroy();
			await rm(entry.file, { force: true });
		}
	}

	#entry(id: string): Entry {
		const entry = ID.test(id) ? this.#entries.get(id) : undefined;
		if (!entry) throw ApiError.notFound("Upload");
		return entry;
	}

	#take(id: string): Entry {
		const entry = this.#entry(id);
		if (entry.busy || entry.received !== entry.size) {
			throw new ApiError(409, "upload_incomplete", i18nMsg("This upload has {received} of {size} bytes; send the rest first", { received: entry.received, size: entry.size }), { received: entry.received });
		}
		this.#entries.delete(id);
		return entry;
	}

	async #sweep(): Promise<void> {
		const cutoff = Date.now() - ABANDONED_MS;
		for (const [id, entry] of this.#entries) if (!entry.busy && entry.touchedAt < cutoff) await this.discard(id);
	}
}

function view(id: string, entry: Entry): StagedUpload {
	return { id, size: entry.size, received: entry.received, partBytes: UPLOAD_PART_BYTES };
}

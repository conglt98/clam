import { type ApiErrorBody, type StagedUpload, UPLOAD_PART_BYTES, routes } from "@clam/contracts";
import { authGate } from "@/features/auth/gate.ts";
import { t } from "@/i18n";
import { api, ApiError, localUrl } from "./api.ts";

export interface UploadHandle<T> {
	promise: Promise<T>;
	abort(): void;
}

/** Attempts per part before the upload fails (network drop, 5xx, Cloudflare 52x). */
const PART_ATTEMPTS = 4;

interface Sending {
	xhr: XMLHttpRequest | null;
	aborted: boolean;
}

/**
 * Sends the raw bytes of `file` (Content-Type = the file's type) with upload progress. A file larger than one part goes in
 * parts (`routes.uploads`): every request then ends well within Cloudflare's 100 s answer timeout and 100 MB body cap
 * on the public domain, and a part that fails is sent again on its own. Rejects with `ApiError` (so callers can branch on
 * `status`/`code`) or an `AbortError` DOMException.
 */
export function uploadFile<T>(url: string, file: File, onProgress?: (sent: number, total: number) => void, options: { method?: "POST" | "PUT" } = {}): UploadHandle<T> {
	const method = options.method ?? "POST";
	const sending: Sending = { xhr: null, aborted: false };
	const promise =
		file.size > UPLOAD_PART_BYTES
			? sendInParts<T>(method, url, file, sending, onProgress)
			: send<T>(sending, method, url, file, file.type || "application/octet-stream", (sent) => onProgress?.(sent, file.size)).then((result) => {
					onProgress?.(file.size, file.size);
					return result;
				});
	return {
		promise,
		abort: () => {
			sending.aborted = true;
			sending.xhr?.abort();
		},
	};
}

async function sendInParts<T>(method: string, url: string, file: File, sending: Sending, onProgress?: (sent: number, total: number) => void): Promise<T> {
	const staged = await api.post<StagedUpload>(routes.uploads, { size: file.size });
	try {
		let offset = 0;
		let failures = 0;
		while (offset < file.size) {
			if (sending.aborted) throw abortError();
			const start = offset;
			const part = file.slice(start, Math.min(start + staged.partBytes, file.size));
			try {
				offset = (await send<StagedUpload>(sending, "PUT", localUrl(routes.upload(staged.id), { offset: start }), part, "application/octet-stream", (sent) => onProgress?.(start + sent, file.size))).received;
				failures = 0;
			} catch (error) {
				if (isAbort(error) || !(error instanceof ApiError)) throw error;
				// The server has a different count (a part that landed although its answer was lost): continue from there.
				const received = (error.details as { received?: unknown } | undefined)?.received;
				if (error.code === "upload_offset" && typeof received === "number") {
					offset = received;
					continue;
				}
				// A dropped connection, a busy server, a Cloudflare 52x, or the server still finishing the previous attempt of this part.
				const retryable = error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500 || error.code === "upload_busy";
				if (!retryable || ++failures >= PART_ATTEMPTS) throw error;
				await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** failures));
			}
		}
		const result = await send<T>(sending, method, `${url}${url.includes("?") ? "&" : "?"}staged=${encodeURIComponent(staged.id)}`, null, file.type || "application/octet-stream", () => {});
		onProgress?.(file.size, file.size);
		return result;
	} catch (error) {
		// Taken over or not, the parts are of no further use: never leave them on the machine.
		void api.delete(routes.upload(staged.id)).catch(() => {});
		throw error;
	}
}

function abortError(): DOMException {
	return new DOMException(t("Upload cancelled"), "AbortError");
}

/** One XHR (only XHR reports bytes sent). */
function send<T>(sending: Sending, method: string, url: string, body: Blob | null, contentType: string, onSent: (sent: number) => void): Promise<T> {
	if (sending.aborted) return Promise.reject(abortError());
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	// Executor form: the web build's lib predates `Promise.withResolvers` (and so do the Safari versions it supports).
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	const xhr = new XMLHttpRequest();
	sending.xhr = xhr;
	xhr.open(method, url);
	xhr.setRequestHeader("content-type", contentType);
	xhr.setRequestHeader("accept", "application/json");
	xhr.upload.onprogress = (e) => {
		if (e.lengthComputable) onSent(e.loaded);
	};
	xhr.onerror = () => reject(new ApiError(0, "network", t("Cannot reach the CL Agent Mesh server. Is it running?")));
	xhr.onabort = () => reject(abortError());
	xhr.onload = () => {
		let json: unknown;
		try {
			json = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
		} catch {
			json = undefined;
		}
		if (xhr.status >= 200 && xhr.status < 300) {
			resolve(json as T);
			return;
		}
		const err = (json as ApiErrorBody | undefined)?.error;
		if (xhr.status === 401 && err?.code === "auth_required") authGate.require();
		reject(new ApiError(xhr.status, err?.code ?? `http_${xhr.status}`, err?.message ?? (xhr.statusText || t("Upload failed ({status})", { status: xhr.status })), err?.details, err?.i18n));
	};
	xhr.send(body);
	return promise;
}

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === "AbortError";

/** Files from a clipboard paste event (screenshots, copied files). */
export function filesFromClipboard(e: ClipboardEvent | React.ClipboardEvent): File[] {
	const out: File[] = [];
	for (const item of Array.from(e.clipboardData?.items ?? [])) {
		if (item.kind !== "file") continue;
		const f = item.getAsFile();
		if (f) out.push(f.name && f.name !== "image.png" ? f : new File([f], `pasted-${Date.now().toString(36)}.${(f.type.split("/")[1] ?? "bin").replace(/[^a-z0-9]/gi, "")}`, { type: f.type }));
	}
	return out;
}

export function hasFiles(e: DragEvent | React.DragEvent): boolean {
	return Array.from(e.dataTransfer?.types ?? []).includes("Files");
}

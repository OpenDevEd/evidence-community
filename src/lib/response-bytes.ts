/**
 * Response copies its input. Give it a view of just the file, even when
 * the bytes share a larger allocation. SharedArrayBuffer needs a copy.
 */
export function responseBytes(bytes: Uint8Array) {
	const { buffer, byteOffset, byteLength } = bytes;
	return buffer instanceof ArrayBuffer
		? new Uint8Array(buffer, byteOffset, byteLength)
		: new Uint8Array(bytes);
}

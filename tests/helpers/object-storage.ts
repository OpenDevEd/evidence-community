type StoredFile = { bytes: Uint8Array<ArrayBuffer>; contentType: string };

/**
 * R2 as its HTTP address answers, a map of files by `bucket/path`, so a test reads what is left in it after the
 * library's storage has run.
 */
export class ObjectStorageFake {
	readonly files = new Map<string, StoredFile>();

	constructor(private readonly host: string) {}

	put(file: string, content: string, contentType = "application/pdf") {
		this.files.set(file, { bytes: new TextEncoder().encode(content), contentType });
	}

	/** As Next's fetch answers inside a request: it keeps a copy of every read, whose body nobody takes. */
	readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const request = new Request(input, init);
		const answer = await this.answer(request);
		if (request.method !== "GET" || !answer.body) return answer;
		const [body, kept] = answer.body.tee();
		this.kept.push(kept);
		return new Response(body, answer);
	};
	private readonly kept: ReadableStream[] = [];

	private async answer(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (url.host !== this.host) throw new Error(`Unexpected request to ${url.host}`);
		const file = decodeURIComponent(url.pathname).slice(1);
		const held = this.files.get(file);
		if (request.method === "GET") return held ? new Response(held.bytes, { headers: { "content-length": String(held.bytes.byteLength) } }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
		if (request.method === "DELETE") {
			this.files.delete(file);
			return new Response(null, { status: 204 });
		}
		this.files.set(file, { bytes: new Uint8Array(await request.arrayBuffer()), contentType: request.headers.get("content-type") ?? "" });
		return new Response(null, { status: 200 });
	}
}

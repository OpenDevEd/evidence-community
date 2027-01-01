/** What an address asks of storage: a file of `store`, by its bucket and path. */
type Target = { store: Map<string, StoredFile>; file: string };
type StoredFile = { bytes: Uint8Array<ArrayBuffer>; contentType: string };

const text = (value: unknown) => (value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(0));

/**
 * R2 and Supabase storage as their HTTP addresses answer, each a map of files by `bucket/path`, so a test reads what
 * is left in either after the library's storage has run.
 */
export class ObjectStorageFake {
	readonly r2 = new Map<string, StoredFile>();
	readonly supabase = new Map<string, StoredFile>();
	/** What Supabase's network holds: it goes on sending a removed file for a while. */
	private readonly supabaseNetwork = new Map<string, StoredFile>();
	/** How many files Supabase has sent, which is what it bills. */
	supabaseDownloads = 0;
	/** Runs once, after the next file is stored in R2. */
	afterR2Write: (() => Promise<void>) | null = null;

	constructor(private readonly hosts: { r2: string; supabase: string }) {}

	put(store: "r2" | "supabase", file: string, content: string, contentType = "application/pdf") {
		this[store].set(file, { bytes: new TextEncoder().encode(content), contentType });
	}

	readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		const path = decodeURIComponent(url.pathname);
		const body = text(new Uint8Array(await request.clone().arrayBuffer()));
		if (url.host === this.hosts.r2) return this.answerR2(request, { store: this.r2, file: path.slice(1) }, body);
		if (url.host !== this.hosts.supabase) throw new Error(`Unexpected request to ${url.host}`);
		return this.answerSupabase(request, path.replace(/^\/storage\/v1\/object\//u, ""));
	};

	private async answerR2(request: Request, { store, file }: Target, body: Uint8Array<ArrayBuffer>) {
		const held = store.get(file);
		if (request.method === "GET") return held ? new Response(held.bytes, { headers: { "content-length": String(held.bytes.byteLength) } }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
		if (request.method === "DELETE") {
			store.delete(file);
			return new Response(null, { status: 204 });
		}
		if (held && request.headers.get("if-none-match") === "*") return new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 });
		store.set(file, { bytes: body, contentType: request.headers.get("content-type") ?? "" });
		const hook = this.afterR2Write;
		this.afterR2Write = null;
		await hook?.();
		return new Response(null, { status: 200 });
	}

	private async answerSupabase(request: Request, file: string) {
		if (request.method === "DELETE") {
			const { prefixes } = (await request.json()) as { prefixes: string[] };
			for (const path of prefixes) this.supabase.delete(`${file}/${path}`);
			return Response.json([]);
		}
		const held = this.supabase.get(file) ?? (request.method === "GET" ? this.supabaseNetwork.get(file) : undefined);
		if (!held) return Response.json({ statusCode: "404", error: "not_found", message: "Object not found" }, { status: 400 });
		if (request.method === "HEAD") return new Response(null, { status: 200 });
		this.supabaseDownloads += 1;
		this.supabaseNetwork.set(file, held);
		return new Response(held.bytes, { headers: { "content-type": held.contentType } });
	}
}

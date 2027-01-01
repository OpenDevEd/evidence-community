import { createHash } from "node:crypto";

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
	/** How many files Supabase has sent, which is what it bills. */
	supabaseDownloads = 0;

	constructor(private readonly hosts: { r2: string; supabase: string }) {}

	put(store: "r2" | "supabase", file: string, content: string, contentType = "application/pdf") {
		this[store].set(file, { bytes: new TextEncoder().encode(content), contentType });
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
		const path = decodeURIComponent(url.pathname);
		const body = text(new Uint8Array(await request.clone().arrayBuffer()));
		if (url.host === this.hosts.r2 && url.searchParams.has("list-type")) return this.listR2(`${path.slice(1)}/${url.searchParams.get("prefix")}`, `${path.slice(1)}/`);
		if (url.host === this.hosts.r2) return this.answerR2(request, { store: this.r2, file: path.slice(1) }, body);
		if (url.host !== this.hosts.supabase) throw new Error(`Unexpected request to ${url.host}`);
		return this.answerSupabase(request, path.replace(/^\/storage\/v1\/object\//u, ""));
	}

	private listR2(prefix: string, bucket: string) {
		const keys = [...this.r2.keys()].filter((file) => file.startsWith(prefix)).map((file) => `<Contents><Key>${encodeURIComponent(file.slice(bucket.length))}</Key><ETag>&quot;${createHash("md5").update(this.r2.get(file)!.bytes).digest("hex")}&quot;</ETag></Contents>`);
		return new Response(`<ListBucketResult>${keys.join("")}</ListBucketResult>`);
	}

	private async answerR2(request: Request, { store, file }: Target, body: Uint8Array<ArrayBuffer>) {
		const held = store.get(file);
		if (request.method === "GET") return held ? new Response(held.bytes, { headers: { "content-length": String(held.bytes.byteLength) } }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
		if (request.method === "DELETE") {
			store.delete(file);
			return new Response(null, { status: 204 });
		}
		store.set(file, { bytes: body, contentType: request.headers.get("content-type") ?? "" });
		return new Response(null, { status: 200 });
	}

	private async answerSupabase(request: Request, file: string) {
		if (file.startsWith("list-v2/")) {
			const folder = `${file.slice("list-v2/".length)}/`;
			return Response.json({ hasNext: false, folders: [], objects: [...this.supabase.keys()].filter((name) => name.startsWith(folder)).map((name) => ({ name: name.slice(folder.length) })) });
		}
		if (request.method === "DELETE") {
			const { prefixes } = (await request.json()) as { prefixes: string[] };
			for (const path of prefixes) this.supabase.delete(`${file}/${path}`);
			return Response.json([]);
		}
		if (request.method === "POST" || request.method === "PUT") {
			const sent = request.headers.get("content-type")?.startsWith("multipart/") ? [...(await request.formData()).values()].find((value) => value instanceof File) : await request.blob();
			this.supabase.set(file, { bytes: new Uint8Array(await (sent as Blob).arrayBuffer()), contentType: "" });
			return Response.json({ Key: file, Id: "1" });
		}
		const held = this.supabase.get(file);
		if (!held) return Response.json({ statusCode: "404", error: "not_found", message: "Object not found" }, { status: 400 });
		if (request.method === "HEAD") return new Response(null, { status: 200 });
		this.supabaseDownloads += 1;
		return new Response(held.bytes, { headers: { "content-type": held.contentType } });
	}
}

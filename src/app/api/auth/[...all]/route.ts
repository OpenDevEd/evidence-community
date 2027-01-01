import { toNextJsHandler } from "better-auth/next-js";

import { withVisitorAddress } from "@/lib/client-ip";
import { getReaderAuth } from "@/lib/readers/instance";

async function handle(request: Request) {
	const { auth } = await getReaderAuth();
	return auth.handler(new Request(request, { headers: withVisitorAddress(request.headers) }));
}

export const { GET, POST } = toNextJsHandler(handle);

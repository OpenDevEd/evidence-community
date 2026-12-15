import { fileDisposition } from "@/lib/file-disposition";
import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { itemReviewFile } from "@/db/schema/review";
import { ADMIN_CONTENT_PERMISSION } from "@/lib/admin/access";
import { ADMIN_RESPONSE_HEADERS, handleAdminResponse } from "@/lib/admin/http";
import { getNativeFileRuntime } from "@/lib/admin/file-runtime";
import { ItemNotFoundError } from "@/lib/admin/native-item-service";
import { responseBytes } from "@/lib/response-bytes";

export async function GET(
	request: NextRequest,
	{ params }: { params: Promise<{ id: string; key: string }> },
) {
	return handleAdminResponse(request, ADMIN_CONTENT_PERMISSION, async () => {
		const [{ id, key }, runtime] = await Promise.all([
			params,
			getNativeFileRuntime(),
		]);
		const [file] = await runtime.db
			.select()
			.from(itemReviewFile)
			.where(
				and(
					eq(itemReviewFile.reviewId, z.string().uuid().parse(id)),
					eq(itemReviewFile.itemKey, key),
				),
			);
		if (!file?.file || !file.objectPath) throw new ItemNotFoundError(key);
		const bytes = await runtime.storage.downloadPrivate(file.objectPath);
		return new NextResponse(responseBytes(bytes), {
			headers: {
				...ADMIN_RESPONSE_HEADERS,
				"Content-Type": "application/pdf",
				"Content-Disposition": fileDisposition(file.file.filename, "inline"),
				"X-Content-Type-Options": "nosniff",
			},
		});
	});
}

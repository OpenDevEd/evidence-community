import { notFound } from "next/navigation";
import { displayRecord, getPageItem } from "@/app/api/cache";
import ItemPage from "@/components/features/newlib/ItemPage";
import type { ItemGetResponse } from "@/app/api/item/types";

export default async function NewLibPage({
	params,
}: {
	params: Promise<{ key: string }>;
}) {
	const { key } = await params;
	const data = displayRecord(await getPageItem(key));

	if (!data?.item) {
		return notFound();
	}
	return <ItemPage data={data as ItemGetResponse} loading={false} />;
}

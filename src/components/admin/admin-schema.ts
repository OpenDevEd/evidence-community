import type { AdminItemDetail } from "@/lib/admin/types";
import {
	describeZoteroField,
	type ZoteroFieldDescriptor,
} from "@opendeved/evidence-library-core/zotero-schema";
import {
	ADMIN_SHARED_PAYLOAD_FIELDS,
	adminSharedPayloadFieldsForZoteroItemType,
	adminSpecialFieldsForZoteroItemType,
} from "@/lib/admin/item-fields";

export type AdminSchemaDefinition = {
	creatorTypes: Array<{
		creatorType: string;
		primary?: boolean;
	}>;
	fields: Array<{
		baseField?: string;
		field: string;
	}>;
	itemType: string;
};

export function adminFieldDescriptors(
	definition: AdminSchemaDefinition | undefined,
): ZoteroFieldDescriptor[] {
	if (!definition) return [];
	const fields = definition.fields.map(describeZoteroField);
	const known = new Set(fields.map(({ field }) => field));
	for (const field of adminSpecialFieldsForZoteroItemType(
		definition.itemType,
	)) {
		if (known.has(field)) continue;
		fields.push({ field, semanticField: field, type: "text" });
	}
	return fields;
}

export function humanizeAdminField(value: string) {
	const words = value
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/[_-]+/g, " ")
		.split(" ");
	const acronyms = new Set(["doi", "isbn", "issn", "pmid", "tv", "url"]);
	return words
		.map((word) =>
			acronyms.has(word.toLowerCase())
				? word.toUpperCase()
				: word.replace(/^\w/, (character) => character.toUpperCase()),
		)
		.join(" ");
}

export function definitionFor(
	definitions: readonly AdminSchemaDefinition[],
	itemType: string,
) {
	return (
		definitions.find(
			(definition) =>
				definition.itemType.toLowerCase() === itemType.toLowerCase(),
		) ?? definitions[0]
	);
}

/**
 * An attachment as its working version leaves it, for the rules readers see it by (attachment-visibility.ts). The
 * payload gives its tags and URL. What it holds never comes from the payload, which a draft can't change it in: a
 * staged upload makes it a PDF, a pending removal leaves it empty, and otherwise it is what its row holds now.
 */
export function editedAttachment(
	detail: Pick<AdminItemDetail, "itemType" | "fileKind" | "fileDraft" | "fileRemovalPending">,
	payload: Record<string, unknown>,
) {
	const held = detail.fileRemovalPending
		? { linkMode: null, contentType: null }
		: detail.fileDraft
			? { linkMode: "imported_file", contentType: "application/pdf" }
			: detail.fileKind;
	return {
		itemType: detail.itemType,
		...held,
		url: typeof payload.url === "string" ? payload.url : null,
		tags: Array.isArray(payload.tags) ? payload.tags.filter((tag): tag is string => typeof tag === "string") : [],
	};
}

export function editablePayloadFromDetail(
	detail: AdminItemDetail,
	definitions: readonly AdminSchemaDefinition[],
) {
	if (detail.draft) return { ...detail.draft.payload };
	const definition = definitionFor(definitions, detail.itemType);
	const published = detail.published ?? {};
	const payload = sharedPayloadFromDetail(detail, definition);
	for (const { field } of adminFieldDescriptors(definition)) {
		const value = published[field];
		if (value !== null && value !== undefined) payload[field] = value;
	}
	return payload;
}

function sharedPayloadFromDetail(
	detail: AdminItemDetail,
	definition: AdminSchemaDefinition | undefined,
) {
	const published = detail.published ?? {};
	const sharedFields = definition
		? adminSharedPayloadFieldsForZoteroItemType(definition)
		: ADMIN_SHARED_PAYLOAD_FIELDS;
	const values: Record<string, unknown> = {
		itemType: definition?.itemType ?? detail.itemType,
		tags: detail.tags,
		collections: detail.collectionKeys,
		links: detail.links.publishedKeys,
		...Object.fromEntries(
			(["countryFocus", "openAccess", "studyType", "licence", "fileAccess", "topics"] as const).map((field) => [field, published[field] ?? null]),
		),
		creators: published.creators ?? detail.creators,
		...(detail.parentItem ? { parentItem: detail.parentItem } : {}),
	};
	return Object.fromEntries(
		Object.entries(values).filter(([field]) => sharedFields.has(field)),
	);
}

export function payloadForItemType(
	payload: Record<string, unknown>,
	nextDefinition: AdminSchemaDefinition,
) {
	const nextFields = new Set(
		adminFieldDescriptors(nextDefinition).map(({ field }) => field),
	);
	const sharedFields =
		adminSharedPayloadFieldsForZoteroItemType(nextDefinition);
	return Object.fromEntries(
		Object.entries({
			...payload,
			itemType: nextDefinition.itemType,
		}).filter(([field]) => {
			if (sharedFields.has(field)) return true;
			return nextFields.has(field);
		}),
	);
}

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
	jsonObjectSchema,
	jsonValueSchema,
	MAX_SOURCE_RECORD_BYTES,
	sourceIngestionBatchSchema,
	type SourceCollectionUpsert,
	type SourceItemUpsert,
} from "@/lib/source-ingestion/batch-schema";
import {
	sourceCollectionFingerprint,
	sourceItemFingerprint,
} from "@/lib/source-ingestion/fingerprint";

function batch() {
	return {
		sourceConnectionKey: "zotero-example",
		expectedCursor: {},
		nextCursor: { version: 1 },
		mappingProfileVersion: "zotero-v1",
		fetchedAt: new Date("2026-07-29T12:00:00.000Z"),
		collections: [],
		items: [
			{
				operation: "upsert",
				sourceRecordKey: "ITEM0001",
				remoteVersion: "1",
				raw: { key: "ITEM0001", version: 1 },
				metadata: {
					itemType: "Attachment",
					title: "Example PDF",
					tags: ["publishPDF"],
				},
				parentSourceRecordKey: "PARENT01",
				collections: [
					{ sourceRecordKey: "COLL0001" },
					{
						sourceConnectionKey: "mendeley-shared",
						sourceRecordKey: "SHARED01",
					},
				],
				aliases: [{ key: "zotero:ITEM0001", kind: "provider-uri" }],
				citationMetric: {
					citedByCount: 17,
					referencedWorksCount: 4,
				},
				referencedSourceRecordKeys: ["WORK0002", "WORK0003"],
				file: {
					url: "https://storage.example.org/file.pdf",
					contentType: "application/pdf",
					filename: "file.pdf",
					coverUrl: "https://storage.example.org/cover.png",
					coverWidth: 1200,
					coverHeight: 1600,
				},
			},
		],
	};
}

describe("sourceIngestionBatchSchema", () => {
	it("accepts provider-neutral records and cross-source memberships", () => {
		const parsed = sourceIngestionBatchSchema.parse(batch());
		expect(parsed.items).toHaveLength(1);
		expect(parsed.items[0]).toMatchObject({
			citationMetric: {
				citedByCount: 17,
				referencedWorksCount: 4,
			},
			operation: "upsert",
			referencedSourceRecordKeys: ["WORK0002", "WORK0003"],
			sourceRecordKey: "ITEM0001",
		});
	});

	it("rejects invalid source citation metrics", () => {
		const input = batch();
		input.items[0]!.citationMetric.citedByCount = -1;

		expect(sourceIngestionBatchSchema.safeParse(input).success).toBe(false);
	});

	it("rejects duplicate source record keys", () => {
		const input = batch();
		input.items.push({ ...input.items[0]! });
		const parsed = sourceIngestionBatchSchema.safeParse(input);
		expect(parsed.success).toBe(false);
		if (!parsed.success) {
			expect(parsed.error.issues[0]?.message).toContain(
				"Duplicate items sourceRecordKey",
			);
		}
	});

	it("rejects delete and upsert operations for the same item", () => {
		const original = batch();
		const parsed = sourceIngestionBatchSchema.safeParse({
			...original,
			items: [
				...original.items,
				{
					operation: "delete",
					sourceRecordKey: original.items[0]!.sourceRecordKey,
				},
			],
		});
		expect(parsed.success).toBe(false);
		if (!parsed.success) {
			expect(parsed.error.issues[0]?.message).toContain(
				"Duplicate items sourceRecordKey",
			);
		}
	});

	it("requires complete cover metadata", () => {
		const input = batch();
		const item = input.items[0]!;
		item.file = {
			...item.file!,
			coverHeight: undefined as never,
		};
		const parsed = sourceIngestionBatchSchema.safeParse(input);
		expect(parsed.success).toBe(false);
		if (!parsed.success) {
			expect(
				parsed.error.issues.some((issue) =>
					issue.message.includes(
						"coverUrl, coverWidth, and coverHeight",
					),
				),
			).toBe(true);
		}
	});

	it("keeps a detached snapshot of nested data, including unrecognised fields", () => {
		const input = {
			nested: [{ list: [0, false, null, "value"], ["__proto__"]: 42 }],
			constructor: { active: true },
		};
		const parsed = jsonObjectSchema.parse(input);
		input.nested[0]!.list[0] = 1;
		input.constructor.active = false;
		expect(parsed.nested).toStrictEqual([{ list: [0, false, null, "value"] }]);
		expect(parsed.constructor).toStrictEqual({ active: true });
	});

	it("matches the JSON schema on provider data and malformed fields", () => {
		const json = z.json();
		for (const value of [{ nested: [false, 0, "text", null], ["__proto__"]: {} }, [[-0]], { bad: [Infinity] }, { nested: undefined }]) {
			const expected = json.safeParse(value);
			const result = jsonValueSchema.safeParse(value);
			expect(result.success).toBe(expected.success);
			expect(result.data).toStrictEqual(expected.data);
			expect(result.error?.issues).toEqual(expected.error?.issues);
		}
	});

	it("refuses cycles and extreme nesting before fingerprinting", () => {
		const cycle: unknown[] = [];
		cycle.push(cycle);
		let deep: unknown = null;
		for (let i = 0; i < 3000; i++) deep = { child: deep };
		for (const raw of [cycle, deep]) {
			const result = jsonObjectSchema.safeParse({ raw });
			expect(result.error?.issues[0]?.path).toEqual(["raw"]);
		}
	});

	it("rejects non-JSON values nested in arrays and records at the original field", () => {
		for (const bad of [undefined, NaN, Infinity, new Date(), new Map(), Symbol("value"), { [Symbol("key")]: 0 }]) {
			const result = jsonObjectSchema.safeParse({ extra: [{ bad }] });
			expect(result.success).toBe(false);
			expect(result.error?.issues[0]?.path).toEqual(["extra"]);
		}
	});

	it("rejects non-JSON source snapshots", () => {
		const input = batch();
		input.items[0]!.raw = {
			invalid: BigInt(1),
		} as never;
		expect(sourceIngestionBatchSchema.safeParse(input).success).toBe(false);
	});

	it("rejects duplicate collection identities after applying the connection default", () => {
		const input = batch();
		input.items[0]!.collections = [
			{ sourceRecordKey: "COLL0001" },
			{
				sourceConnectionKey: input.sourceConnectionKey,
				sourceRecordKey: "COLL0001",
			},
		];
		const parsed = sourceIngestionBatchSchema.safeParse(input);
		expect(parsed.success).toBe(false);
		if (!parsed.success) {
			expect(
				parsed.error.issues.some(
					(issue) =>
						issue.message === "Duplicate collection reference",
				),
			).toBe(true);
		}
	});

	it("bounds individual provider records", () => {
		const input = batch();
		input.items[0]!.raw = {
			oversized: "x".repeat(MAX_SOURCE_RECORD_BYTES),
		} as never;
		const parsed = sourceIngestionBatchSchema.safeParse(input);
		expect(parsed.success).toBe(false);
		if (!parsed.success) {
			expect(
				parsed.error.issues.some((issue) =>
					issue.message.includes("Source record exceeds"),
				),
			).toBe(true);
		}
	});

	it("requires an exact MD5 for a managed published file", () => {
		const input = batch();
		(input.items[0]! as { file: unknown }).file = {
			...input.items[0]!.file!,
			md5: "not-an-md5",
			linkMode: "imported_file",
			mtime: null,
			charset: null,
			fullText: "PDF text",
			managedPublication: {
				objectPath: "published/document.pdf",
				coverObjectPath: "published/cover.png",
				sizeBytes: 12,
				sha256: "a".repeat(64),
				pageCount: 1,
				staged: false,
			},
		};
		const parsed = sourceIngestionBatchSchema.safeParse(input);
		expect(parsed.success).toBe(false);
		if (!parsed.success) {
			expect(parsed.error.issues).toContainEqual(
				expect.objectContaining({
					path: ["items", 0, "file", "md5"],
					message:
						"managedPublication requires a lowercase MD5 checksum",
				}),
			);
		}
	});
});

describe("sourceItemFingerprint", () => {
	it("tracks canonical sidecars while ignoring version and JSON key order", () => {
		const parsed = sourceIngestionBatchSchema.parse(batch());
		const record = parsed.items[0] as SourceItemUpsert;
		const baseline = sourceItemFingerprint(record);
		const variants: SourceItemUpsert[] = [
			{ ...record, aliases: [] },
			{
				...record,
				citationMetric: {
					...record.citationMetric!,
					citedByCount: 18,
				},
			},
			{ ...record, collections: [] },
			{ ...record, file: { ...record.file!, md5: "changed" } },
			{ ...record, metadata: { ...record.metadata, title: "Changed" } },
			{ ...record, parentSourceRecordKey: "PARENT02" },
			{ ...record, raw: { ...record.raw, version: 2 } },
			{ ...record, referencedSourceRecordKeys: ["WORK0004"] },
			{
				...record,
				sourceDates: {
					addedAt: new Date("2026-07-28T00:00:00.000Z"),
					modifiedAt: null,
				},
			},
		];

		for (const variant of variants) {
			expect(sourceItemFingerprint(variant)).not.toBe(baseline);
		}
		expect(sourceItemFingerprint({ ...record, remoteVersion: "2" })).toBe(
			baseline,
		);
		expect(
			sourceItemFingerprint({
				...record,
				raw: { version: 1, key: "ITEM0001" },
			}),
		).toBe(baseline);
	});
});

describe("sourceCollectionFingerprint", () => {
	it("tracks collection content while keeping the transport version out of the hash", () => {
		const record: SourceCollectionUpsert = {
			operation: "upsert",
			sourceRecordKey: "COLL0001",
			remoteVersion: "1",
			raw: { key: "COLL0001", version: 1 },
			data: {
				name: "Collection",
				numCollections: 0,
				numItems: 1,
				relations: {},
			},
			parentSourceRecordKey: null,
		};
		const baseline = sourceCollectionFingerprint(record);
		expect(
			sourceCollectionFingerprint({ ...record, remoteVersion: "2" }),
		).toBe(baseline);
		expect(
			sourceCollectionFingerprint({
				...record,
				data: { ...record.data, name: "Changed" },
			}),
		).not.toBe(baseline);
		expect(
			sourceCollectionFingerprint({
				...record,
				parentSourceRecordKey: "PARENT01",
			}),
		).not.toBe(baseline);
	});
});

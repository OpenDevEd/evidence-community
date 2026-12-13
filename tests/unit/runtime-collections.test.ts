import { describe, expect, it } from "vitest";

import type { Collection } from "@/app/api/collections/types";
import {
	applyRuntimeCollectionConfiguration,
	buildHierarchy,
	collectionBranchKeys,
	collectionSections,
	RuntimeCollectionConfigurationError,
} from "@/lib/collections";

const timestamp = new Date("2026-07-28T00:00:00.000Z");

function collection(
	key: string,
	parentCollection: string | null = null,
	name = key,
): Collection {
	return {
		key,
		sourceConnectionKey: "native",
		sourceRecordKey: key,
		revision: 1,
		sortOrder: 1024,
		numCollections: 0,
		numItems: 1,
		name,
		deleted: 0,
		deletedAt: null,
		parentCollection,
		relations: null,
		createdAt: timestamp,
		updatedAt: timestamp,
	};
}

describe("runtime collection configuration", () => {
	it("applies configured title, enabled state, and order without mutating database rows", () => {
		const databaseCollections = [
			collection("root-b", null, "Database B"),
			collection("child-a", "root-a", "Child A"),
			collection("root-a", null, "Database A"),
			collection("root-c", null, "Database C"),
		];
		const original = structuredClone(databaseCollections);

		const result = applyRuntimeCollectionConfiguration(
			databaseCollections,
			[
				{
					id: "root-b",
					title: "Configured B",
					enabled: true,
					order: 20,
				},
				{
					id: "root-a",
					title: "Configured A",
					enabled: true,
					order: 10,
				},
				{
					id: "root-c",
					enabled: false,
					order: 0,
				},
			],
		);

		expect(result.map(({ key }) => key)).toEqual([
			"root-a",
			"child-a",
			"root-b",
		]);
		expect(result.find(({ key }) => key === "root-a")?.title).toBe(
			"Configured A",
		);
		expect(result.find(({ key }) => key === "child-a")).toMatchObject({
			title: "Configured A",
			originalFacet: "root-a",
		});
		expect(result.find(({ key }) => key === "root-b")?.title).toBe(
			"Configured B",
		);
		expect(databaseCollections).toEqual(original);
	});

	it("uses database names when no configured title is provided", () => {
		const result = applyRuntimeCollectionConfiguration(
			[collection("root-a", null, "Database title")],
			[{ id: "root-a", enabled: true }],
		);

		expect(result[0]?.title).toBe("Database title");
	});

	it("removes an explicitly disabled nested collection and its descendants", () => {
		const result = applyRuntimeCollectionConfiguration(
			[
				collection("root-a"),
				collection("child-a", "root-a"),
				collection("grandchild-a", "child-a"),
				collection("child-b", "root-a"),
			],
			[
				{ id: "root-a", enabled: true },
				{ id: "child-a", enabled: false },
			],
		);

		expect(result.map(({ key }) => key)).toEqual(["root-a", "child-b"]);
	});

	it("starts a nested section at its chosen root and gives overlaps to the first section", () => {
		const rows = [
			collection("leaf", "child"), collection("child", "sub"),
			collection("sub", "root"), collection("other", "root"), collection("root"),
		];
		const sections = [
			{ id: "sub", enabled: true, title: "Course" },
			{ id: "root", enabled: true },
		];
		const flat = applyRuntimeCollectionConfiguration(rows, sections);
		expect(flat.map(row => [row.key, row.parentCollection, row.title, row.ancestry, row.originalFacet])).toEqual([
			["sub", null, "Course", [], undefined],
			["child", "sub", "Course", [], "sub"],
			["leaf", "child", "Course", ["child"], "sub"],
			["root", null, "root", [], undefined],
			["other", "root", "root", [], "root"],
		]);
		const tree = buildHierarchy(flat);
		expect(collectionSections(flat, tree, { leaf: 2, other: 0, root: 8, foreign: 5 })).toEqual({
			displayedCollections: [tree[0]],
			counts: { leaf: 2, other: 0, root: 8 },
		});
		const nested = applyRuntimeCollectionConfiguration(rows, sections.toReversed());
		expect(nested.map(row => row.key)).toEqual(["root", "sub", "child", "leaf", "other"]);
		expect(nested[3]).toMatchObject({ title: "root", originalFacet: "root", ancestry: ["sub", "child"] });
	});

	it("keeps disabled ancestors closed even when a descendant is configured separately", () => {
		expect(applyRuntimeCollectionConfiguration(
			[collection("leaf", "child"), collection("child", "root"), collection("root")],
			[{ id: "leaf", enabled: true }, { id: "root", enabled: false }],
		)).toEqual([]);
	});

	it("visits the selected branches once, including overlapping roots and cycles", () => {
		const rows = [
			collection("one", "root"), collection("two", "root"), collection("other"),
			collection("leaf", "two"), collection("first", "second"), collection("second", "first"),
		];
		expect([...collectionBranchKeys(rows, ["first", "leaf", "root"])]).toEqual([
			"root", "two", "leaf", "one", "first", "second",
		]);
	});

	it("resolves duplicate explicit order values by collection ID", () => {
		const result = applyRuntimeCollectionConfiguration(
			[collection("root-b"), collection("root-a")],
			[
				{ id: "root-b", enabled: true, order: 10 },
				{ id: "root-a", enabled: true, order: 10 },
			],
		);

		expect(result.map(({ key }) => key)).toEqual(["root-a", "root-b"]);
	});

	it("rejects configured IDs that are absent from the database", () => {
		expect(() =>
			applyRuntimeCollectionConfiguration(
				[collection("root-a")],
				[
					{ id: "missing-b", enabled: false },
					{ id: "missing-a", enabled: true },
				],
			),
		).toThrowError(
			new RuntimeCollectionConfigurationError(["missing-a", "missing-b"]),
		);
	});
});

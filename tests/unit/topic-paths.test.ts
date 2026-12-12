import { describe, expect, it } from "vitest";
import { topicPaths, topicStatistics } from "@/app/[locale]/statistics/queries/topic-stats";
import { topicsForYear } from "@/components/statistics/topics-for-year";

const shown = new Map([
	["EDU", { title: "Education" }],
	["LIT", { title: "Literacy / reading", parent: "EDU" }],
]);

describe("topic paths", () => {
	it("counts a shared parent once per paper and shows the actual h-index for the selected year", () => {
		const collections = new Map([...shown, ["MATH", { title: "Maths", parent: "EDU" }]]);
		const { topicStats, topicsByYear } = topicStatistics([
			{ topics: ["MATH", "LIT"], citations: 8, year: 2026 },
			{ topics: ["LIT"], citations: 0, year: 2026 },
			{ topics: ["LIT"], citations: 4, year: null },
		], (key) => topicPaths(key, collections));
		// The two dated papers average four citations but only one has been cited.
		const education = topicsForYear(topicStats, topicsByYear, "2026").filter((topic) => topic.id === "EDU");
		expect(education).toMatchObject([{
			itemCount: 2, totalCitations: 8, avgCitationsPerItem: 4, hIndex: 1,
			isLeaf: false, children: ["Maths", "Literacy / reading"],
		}]);
		expect(topicStats.find((topic) => topic.id === "EDU")).toMatchObject({ itemCount: 3, totalCitations: 12, hIndex: 2 });
	});

	it("names a shown collection by its titles, from the top", () => {
		expect(topicPaths("LIT", shown).map((path) => [path.topic, path.level, path.parentTopic])).toEqual([
			["Education", 1, undefined],
			["Literacy / reading", 2, "Education"],
		]);
	});

	it("tells apart collections that share a title by their keys", () => {
		const twins = new Map([["A", { title: "Education" }], ["B", { title: "Education" }]]);
		expect([topicPaths("A", twins)[0]?.id, topicPaths("B", twins)[0]?.id]).toEqual(["A", "B"]);
		expect(topicPaths("LIT", shown).map((path) => [path.id, path.parentId])).toEqual([["EDU", undefined], ["EDU/LIT", "EDU"]]);
	});

	it("leaves out a collection the library does not show", () => {
		expect(topicPaths("INTERNAL", shown)).toEqual([]);
	});

	it("keeps a title with a slash as one topic", () => {
		expect(topicPaths("LIT", shown).at(-1)?.fullPath.split(" › ")).toEqual(["Education", "Literacy / reading"]);
	});
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { cardRequest, citationChoice, citationRequest, loadCardCitations, loadSelectedCitation } from "@/lib/citation-client";
import { formatCitations } from "@/lib/citation-formatter";
import { CITATION_FORMATS, type CitationItem } from "@/lib/citation-formats";

const item = {
	key: "REPORT01", itemType: "Report", title: "Schools in Kenya", date: "2025", publisher: "Education Press",
	creators: [{ firstName: "Jane", lastName: "Smith", creatorType: "author" }],
} satisfies CitationItem;
const url = "https://library.example.org/lib/REPORT01";
afterEach(() => vi.unstubAllGlobals());

function local(title = item.title, style: (typeof CITATION_FORMATS)[number] = CITATION_FORMATS[0]) {
	const source = citationRequest({ ...item, title }, true, "en-GB", url);
	expect(source.card).toBeNull();
	return loadSelectedCitation(citationChoice(source, style).request!);
}

describe("citations from the loaded record", () => {
	it("renders each requested standard style locally and honors the library URL", async () => {
		const fetch = vi.fn(() => { throw new Error("Network unavailable"); });
		vi.stubGlobal("fetch", fetch);
		const results = await Promise.all(CITATION_FORMATS.map((style) => local(item.title, style)));
		expect(results[0].text).toBe("Smith, J. (2025). Schools in Kenya. Education Press. Available at https://library.example.org/lib/REPORT01.");
		expect(results.at(-1)?.text).toContain("url = {https://library.example.org/lib/REPORT01}");
		expect(results.at(-1)?.text).toContain("title = {Schools in {Kenya}}");
		for (const citation of results.slice(0, -1)) expect(citation.text).toContain(item.title);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("formats updated metadata instead of reusing an older record citation", async () => {
		await local();
		const result = await local("Updated school evidence");
		expect(result.text).toContain("Updated school evidence.");
		expect(result.text).not.toContain("Schools in Kenya.");
	});

	it("uses the card's ready styles and only requests formatting for additional ones", async () => {
		const source = citationRequest(item, false, "fr", url);
		const record = citationRequest(item, true, "fr", url).record!;
		const response = { record, citations: await formatCitations(record, "fr", url) };
		for (const style of CITATION_FORMATS) {
			expect(citationChoice(source, style, response)).toEqual({
				available: true, ready: response.citations[style.id], request: null,
			});
		}
		const style = { label: "Nature", id: "nature", asset: "/nature.json.gz" };
		expect(citationChoice(source, style, response).request).toEqual(["citation-style", record, "fr", style, url]);
		expect(citationChoice(source, style, { citations: null, record: null }).available).toBe(false);
	});

	it("uses the same request for compact card preload and display, preserving locale and publication revision", async () => {
		const fetch = vi.fn().mockResolvedValue(Response.json({ citations: null, record: null }));
		vi.stubGlobal("fetch", fetch);
		const { card, record } = citationRequest(item, false, "fr", url);
		expect(record).toBeNull();
		expect(card).toEqual(cardRequest(item, "fr", url));
		expect(card).not.toEqual(cardRequest({ ...item, revision: 2 }, "fr", url));
		await expect(loadCardCitations(card!)).resolves.toEqual({ citations: null, record: null });
		expect(fetch).toHaveBeenCalledWith("/api/item/REPORT01/citation", { headers: { "Accept-Language": "fr" } });
	});
});

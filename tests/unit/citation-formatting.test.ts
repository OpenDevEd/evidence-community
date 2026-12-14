import { describe, expect, it } from "vitest";
import { Cite } from "@citation-js/core";
import { itemToCitationData } from "@/lib/citation-data";
import { formatCitations } from "@/lib/citation-formatter";

const article = {
	key: "ARTICLE1", itemType: "JournalArticle", title: "Evidence & education",
	creators: [{ firstName: "Jane", lastName: "Smith", creatorType: "author" }],
	date: "2026-09", publicationTitle: "Journal of Education",
	volume: "42", issue: "3", pages: "101-109", DOI: "10.1234/example",
};

describe("record citations", () => {
	it.each(["author", "editor"] as const)("distinguishes names with the same surname and initial in Harvard (%s)", async (role) => {
		const data = itemToCitationData({
			...article,
			creators: ["John", "Jane"].map((firstName) => ({ firstName, lastName: "Smith", creatorType: role })),
		})!;
		const { harvard } = await formatCitations(data, "en-GB");
		expect(harvard.text).toContain("Smith, John and Smith, Jane");
		expect(harvard.html).toContain("Smith, John and Smith, Jane");
	});

	it("formats the record with the selected style without a translation service", async () => {
		const data = itemToCitationData(article)!;
		expect(data.issued).toEqual({ "date-parts": [[2026, 9]] });
		const citations = await formatCitations(data, "en-GB");
		expect(citations.apa.text).toBe("Smith, J. (2026). Evidence & education. Journal of Education, 42(3), 101–109. https://doi.org/10.1234/example");
		expect(citations.chicago.text).toContain('Smith, Jane. 2026.');
		expect(citations.harvard.text).toContain("Smith, J. (2026)");
		expect(citations.mla.text).toContain("Smith, Jane.");
		expect(citations.vancouver.text).toContain("Smith J.");
		expect(citations.vancouver.text).toContain("42(3):101–9");
	});

	it("preserves corporate authors, editor roles and canonical report fields", () => {
		const data = itemToCitationData({
			key: "REPORT01", itemType: "Report", title: "Schools in Kenya", number: "KE-4",
			languageName: "en", date: "2025", publisher: "WHO",
			creators: [
				{ name: "World Health Organization", creatorType: "author" },
				{ firstName: "Jane", lastName: "Doe", creatorType: "editor" },
			],
		});
		expect(data).toMatchObject({ type: "report", number: "KE-4", language: "en",
			author: [{ literal: "World Health Organization" }], editor: [{ given: "Jane", family: "Doe" }],
			issued: { "date-parts": [[2025]] },
		});
	});

	it("uses the record identity for a stable BibTeX key and escapes metadata", async () => {
		const data = itemToCitationData({ ...article, title: "A {test}: 50% & more" })!;
		const citations = await formatCitations(data, "en-GB");
		expect(citations.bibtex.text).toMatch(/^@article\{el_ARTICLE1,/);
		expect(citations.bibtex.text).toContain("50\\% \\& more");
		expect(citations.bibtex.text).toContain("10.1234/example");
		expect(citations.bibtex.text).not.toContain("<div");
	});

	it("does not invent a date or author when the source has neither", async () => {
		const data = itemToCitationData({ key: "WEBPAGE1", itemType: "Webpage", title: "Undated evidence" })!;
		expect(data.issued).toBeUndefined();
		const citations = await formatCitations(data, "en-GB");
		expect(citations.apa.text).toBe("Undated evidence. (n.d.).");
	});

	it("does not expose a citation for attachments or a missing title", () => {
		expect(itemToCitationData({ key: "EMPTY001", itemType: "Report", title: "  " })).toBeNull();
		expect(itemToCitationData({ key: "FILE0001", itemType: "Attachment", title: "PDF" })).toBeNull();
	});
});


it("keeps Unicode and TeX-sensitive organization names in reusable BibTeX", async () => {
	const name = "研究 & Development 50% $5 #1_A";
	const data = itemToCitationData({ ...article, title: "Éducation au Sénégal et 教育", creators: [{ name, creatorType: "author" }] })!;
	const { bibtex } = await formatCitations(data, "en-GB");
	const [parsed] = new Cite(bibtex.text).data;
	expect(parsed.title).toBe("Éducation au Sénégal et 教育");
	expect(parsed.author).toEqual([{ family: name }]);
});

it("preserves export metadata alongside formatted citations", async () => {
	const data = itemToCitationData({
		...article, languageName: "fr", abstractNote: "Evidence from schools.", tags: ["Kenya", "Education"],
		creators: [{ firstName: "Mina", lastName: "Ito", creatorType: "translator" }],
	})!;
	const { bibtex } = await formatCitations(data, "en-GB");
	const [parsed] = new Cite(bibtex.text).data;
	expect(parsed).toMatchObject({ language: "fr", abstract: "Evidence from schools.", translator: [{ given: "Mina", family: "Ito" }] });
	expect(String(parsed.keyword).split(/,\s*/)).toEqual(["Education", "Kenya"]);
});


it("preserves styled bibliography text and clickable DOI links alongside plain text", async () => {
  const { formatCitations } = await import("@/lib/citation-formatter");
  const { apa } = await formatCitations({
    id: "rich", "citation-key": "rich", type: "article-journal", title: "Evidence & education",
    author: [{ family: "Smith", given: "Jane" }], issued: { "date-parts": [[2026]] },
    "container-title": "Journal of Education", volume: "42", DOI: "10.1234/evidence",
  }, "en-GB");
  expect(apa.html).toContain("<i>Journal of Education</i>");
  expect(apa.html).toContain('href="https://doi.org/10.1234/evidence"');
  expect(apa.text).toContain("Evidence & education");
  expect(apa.text).not.toMatch(/<[^>]+>/);
});


it("omits reference numbering from a standalone numeric citation without stripping title numbers", async () => {
 const { formatCitations } = await import("@/lib/citation-formatter");
 const { vancouver } = await formatCitations({
  id: "standalone", "citation-key": "standalone", type: "report", title: "2026 education outcomes",
  author: [{ family: "Smith", given: "Jane" }], issued: { "date-parts": [[2026]] },
 }, "en-GB");
 expect(vancouver.text).toMatch(/^Smith J\./);
 expect(vancouver.text).toContain("2026 education outcomes");
 expect(vancouver.html?.replace(/<[^>]+>/g, "").trim()).toMatch(/^Smith J\./);
});

it("keeps numbers across a complete bibliography and leaves the source style unchanged", async () => {
 const { formatBibliography } = await import("@/lib/citation-csl");
 const { default: assets } = await import("@/lib/citation-assets/csl.json");
 const first = itemToCitationData(article)!;
 const second = { ...first, id: "ARTICLE2", title: "Second study" };
 const style = assets.styles["nlm-citation-sequence"];
 const source = structuredClone(style);
 const single = formatBibliography([first], "en-GB", style, {}, false);
 const bulk = formatBibliography([first, second], "en-GB", style, {}, true, "https://library.example.org");
 expect(style).toEqual(source);
 expect(single.text).toMatch(/^Smith J\./);
 expect(bulk.text).toMatch(/^1\. Smith J\./);
 expect(bulk.text).toMatch(/\n\n2\. Smith J\. Second study/);
 expect(bulk.html).toContain('href="https://library.example.org/lib/ARTICLE2"');
 expect(bulk.text.match(/Available at/g)).toHaveLength(2);
});

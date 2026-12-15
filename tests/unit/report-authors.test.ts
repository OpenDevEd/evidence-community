import { expect, it } from "vitest";
import { confirmedAuthor } from "@/lib/source-ingestion/openscholar/report-authors";

const author = { name: "Jéssica Farias Dantas Medeiros", orcid: "0000-0002-1825-0097", affiliations: [], openalexId: "A5055396137" };
const candidate = { id: "https://openalex.org/A5055396137", display_name: "Jessica Farias Dantas Medeiros", orcid: "https://orcid.org/0000-0002-1825-0097" };

it("requires a compatible name even for an ORCID hit and refuses conflicting or ambiguous identities", () => {
	expect(confirmedAuthor(author, [candidate])).toBe("A5055396137");
	expect(confirmedAuthor(author, [{ ...candidate, id: "OSA771" }])).toBe("OSA771");
	expect(confirmedAuthor(author, [{ ...candidate, id: "A771" }])).toBeNull();
	expect(confirmedAuthor(author, [{ ...candidate, id: "OSA771", orcid: null }])).toBeNull();
	expect(confirmedAuthor({ ...author, openalexId: "A5078477692" }, [{ ...candidate, id: "A5078477692", display_name: "Júlia Brito de Medeiros" }])).toBeNull();
	expect(confirmedAuthor(author, [{ ...candidate, orcid: null }])).toBeNull();
	expect(confirmedAuthor({ ...author, openalexId: null }, [candidate, { ...candidate, id: "A88" }])).toBeNull();
});

it("requires independent evidence without ORCID and never assigns the affiliation as the person", () => {
	const person = { ...author, orcid: null, openalexId: null, affiliations: [{ id: "I1", name: "University", country: "" }] };
	expect(confirmedAuthor(person, [candidate])).toBeNull();
	expect(confirmedAuthor(person, [{ ...candidate, last_known_institutions: [{ id: "https://openalex.org/I1" }] }])).toBe("A5055396137");
	expect(confirmedAuthor(person, [candidate], new Set(["A5055396137"]))).toBe("A5055396137");
	expect(confirmedAuthor(person, [{ ...candidate, id: "I1" }])).toBeNull();
});

it("only links an organisation under its own name and with an institutional identifier", () => {
	const organisation = { name: "Open Development & Education", organisation: true, orcid: null, affiliations: [] };
	const institution = { id: "I4405292767", display_name: organisation.name, ror: "https://ror.org/012345678" };
	expect(confirmedAuthor(organisation, [institution])).toBe("I4405292767");
	expect(confirmedAuthor(organisation, [{ ...institution, ror: null }])).toBeNull();
});

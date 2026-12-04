import {expect, it} from "vitest";
import {creatorFromProfile, parseAuthorCatalog} from "@/lib/authors/profiles";

it("splits the selected profile's name as Zotero does, for citations by family name, and keeps the creator role", () => {
  const creator = {creatorType: "editor", firstName: "Old", lastName: "Name", authorProfileId: "previous"};
  expect(creatorFromProfile(creator, {id: "selected", name: "Nguyễn Thị Minh Khai"})).toEqual({creatorType: "editor", firstName: "Nguyễn Thị Minh", lastName: "Khai", authorProfileId: "selected"});
  expect(creator).toEqual({creatorType: "editor", firstName: "Old", lastName: "Name", authorProfileId: "previous"});
  expect(creatorFromProfile({creatorType: "author", name: "Old one-field name"}, {id: "selected", name: "Madonna"})).toEqual({creatorType: "author", firstName: "", lastName: "Madonna", authorProfileId: "selected"});
});

it("resolves the configuration link against the OpenScholar origin", () => {
  const result = parseAuthorCatalog({profileBaseUrl: "https://openscholar.example", profiles: [{id: "profile1", name: "Caitlin Mills", revision: 4, headline: "Professor", affiliation: "University of Minnesota", bio: "", website: "", linkedin: "", orcid: "", openalex: "", photo: "https://example.org/photo.png", canEdit: false}]});
  expect(result.profiles[0]).toMatchObject({url: "https://openscholar.example/authors/profile1", photo: "https://example.org/photo.png", canEdit: false});
});

const index = {papers: 1, citations: 1, hIndex: null, country: "US", topics: []};

it("links an index person instead of a profile, and replaces whichever link the creator had", () => {
  const linked = {creatorType: "author", firstName: "", lastName: "Old", authorProfileId: "profile1"};
  expect(creatorFromProfile(linked, {id: "A5015565298", name: "Esther Duflo", index})).toEqual({creatorType: "author", firstName: "Esther", lastName: "Duflo", indexId: "A5015565298"});
  expect(creatorFromProfile({creatorType: "author", firstName: "Esther", lastName: "Duflo", indexId: "A5015565298"}, {id: "profile1", name: "Esther Duflo"})).toEqual({creatorType: "author", firstName: "Esther", lastName: "Duflo", authorProfileId: "profile1"});
});

it("makes an index organisation an organisation creator with its one-field name", () => {
  const person = {creatorType: "author", firstName: "Grace", lastName: "Hopper"};
  expect(creatorFromProfile(person, {id: "I1334329717", name: "World Bank", index, organisation: {place: "Washington, United States", type: "other"}})).toEqual({creatorType: "author", name: "World Bank", organization: true, indexId: "I1334329717"});
});

it("keeps the family name a record already has when the profile writes the same name in another order", () => {
  const read = {creatorType: "author", firstName: "Wenxuan", lastName: "Wang"};
  expect(creatorFromProfile(read, {id: "profile1", name: "Wang Wenxuan"})).toEqual({creatorType: "author", firstName: "Wenxuan", lastName: "Wang", authorProfileId: "profile1"});
  expect(creatorFromProfile(read, {id: "profile1", name: "Wang Wenxuan Li"})).toEqual({creatorType: "author", firstName: "Wang Wenxuan", lastName: "Li", authorProfileId: "profile1"});
});

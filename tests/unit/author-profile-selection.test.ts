import {expect, it} from "vitest";
import {creatorFromProfile, parseAuthorCatalog} from "@/lib/authors/profiles";

it("uses the selected profile's full name without guessing a split or changing the creator role", () => {
  const creator = {creatorType: "editor", firstName: "Old", lastName: "Name", authorProfileId: "previous"};
  expect(creatorFromProfile(creator, {id: "selected", name: "Nguyễn Thị Minh Khai"})).toEqual({creatorType: "editor", firstName: "", lastName: "Nguyễn Thị Minh Khai", authorProfileId: "selected"});
  expect(creator).toEqual({creatorType: "editor", firstName: "Old", lastName: "Name", authorProfileId: "previous"});
  expect(creatorFromProfile({creatorType: "author", name: "Old institution"}, {id: "selected", name: "Research Collective"})).toEqual({creatorType: "author", name: "Research Collective", authorProfileId: "selected"});
});

it("resolves the configuration link against the OpenScholar origin", () => {
  const result = parseAuthorCatalog({profileBaseUrl: "https://openscholar.example", profiles: [{id: "profile1", name: "Caitlin Mills", revision: 4, headline: "Professor", affiliation: "University of Minnesota", bio: "", website: "", linkedin: "", orcid: "", openalex: "", photo: "https://example.org/photo.png", canEdit: false}]});
  expect(result.profiles[0]).toMatchObject({url: "https://openscholar.example/authors/profile1", photo: "https://example.org/photo.png", canEdit: false});
});

const index = {papers: 1, citations: 1, hIndex: null, country: "US", topics: []};

it("links an index person instead of a profile, and replaces whichever link the creator had", () => {
  const linked = {creatorType: "author", firstName: "", lastName: "Old", authorProfileId: "profile1"};
  expect(creatorFromProfile(linked, {id: "A5015565298", name: "Esther Duflo", index})).toEqual({creatorType: "author", firstName: "", lastName: "Esther Duflo", indexId: "A5015565298"});
  expect(creatorFromProfile({creatorType: "author", name: "Esther Duflo", indexId: "A5015565298"}, {id: "profile1", name: "Esther Duflo"})).toEqual({creatorType: "author", name: "Esther Duflo", authorProfileId: "profile1"});
});

it("makes an index organisation an organisation creator with its one-field name", () => {
  const person = {creatorType: "author", firstName: "Grace", lastName: "Hopper"};
  expect(creatorFromProfile(person, {id: "I1334329717", name: "World Bank", index, organisation: {place: "Washington, United States", type: "other"}})).toEqual({creatorType: "author", name: "World Bank", organization: true, indexId: "I1334329717"});
});

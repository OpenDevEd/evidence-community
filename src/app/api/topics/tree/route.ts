import { publicFilterResponse } from "@/lib/public-filter-response";
import { getPublicTopicTreeJson } from "@/lib/search";
import { topicResponse } from "@/lib/topics/route-response";

export async function GET(request: Request) {
  return topicResponse(config => ({success: true, data: config}), getPublicTopicTreeJson,
    (_input, config) => ["Topic tree request failed", {libraryId: config.authentication.openScholar.libraryId}],
    // The browser reuses the tree for five minutes, then shows it while fetching a newer one.
    json => publicFilterResponse(request, json, "public, max-age=300, stale-while-revalidate=86400"));
}

import type { FacetDistribution } from "@/lib/search-engine";

export type FacetsGetResponse = {
  facetDistribution: FacetDistribution;
  /** How many results each facet counts. `*` is the filtered result. A facet
   * counted without its own filter has the total without that filter. */
  totals: Record<string, number>;
};

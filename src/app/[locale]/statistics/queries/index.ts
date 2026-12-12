import type { Database } from "@/db";
import { withCitationCounts, type CitationMeasure } from "./citation-measure";
import { getAuthorStats } from "./author-stats";
import { getCitationStats } from "./citation-stats";
import { getInstitutionStats } from "./institution-stats";
import { getBasicStats } from "./basic-stats";
import { getTopicStats, openAlexTopicRecords, type ShownCollections } from "./topic-stats";
import type {
	InstitutionStats,
	InstitutionYearStats,
} from "./institution-stats";
import type {
	ItemTypeStats,
	YearStats,
	FieldStats,
	AttachmentStats,
	CitationYearStats,
} from "./basic-stats";
import type { CitationStats, CreatorStats } from "./citation-stats";
import type {
	AuthorCountryStats,
	AuthorStats,
	AuthorProductivityStats,
	AuthorCollaborationStats,
} from "./author-stats";
import type { CollaborationStats } from "./collaboration-stats";
import type { TopicStats, TopicOverview, TopicYearStats } from "./topic-stats";
import type { CitationMeasureOption } from "./citation-measure";

// Export institution-related types and functions
export type {
	InstitutionStats,
	InstitutionYearStats,
} from "./institution-stats";

// Export basic statistics types and functions
export type {
	ItemTypeStats,
	YearStats,
	FieldStats,
	AttachmentStats,
	CitationYearStats,
} from "./basic-stats";

// Export citation-related types and functions
export type { CitationStats, CreatorStats } from "./citation-stats";

// Export author-related types and functions
export type {
	AuthorCountryStats,
	AuthorStats,
	AuthorProductivityStats,
	AuthorCollaborationStats,
} from "./author-stats";

// Export collaboration types and functions
export type { CollaborationStats } from "./collaboration-stats";

// Export topic-related types and functions
export type { TopicStats, TopicOverview, TopicYearStats } from "./topic-stats";

/** Read one consistent set of public records. Keep network calls outside
 * this transaction and run the queries in turn on its single connection. */
export function getStatisticsSnapshot(
	db: Database,
	measure: CitationMeasure,
	hiddenTags: readonly string[],
	shown: ShownCollections,
	includeOpenAlexTopics: boolean,
) {
	return withCitationCounts(db, measure, hiddenTags, async (library) => {
		const authors = await getAuthorStats(library);
		const totals = await getCitationStats(library, authors.authorProductivityStats.totalAuthors);
		return {
			...authors,
			...totals,
			...await getBasicStats(library, totals.citationStats.totalItems, hiddenTags),
			...await getInstitutionStats(library),
			collections: await getTopicStats(library, shown),
			topicRecords: includeOpenAlexTopics ? await openAlexTopicRecords(library) : [],
		};
	});
}

// Comprehensive stats type that combines all statistics
export type ComprehensiveStats = {
	/** When these figures were counted; they are cached, so this can be well before the request. */
	computedAt: string;
	citationMeasure: {
		selectedKey: string;
		options: CitationMeasureOption[];
	};
	institutions: InstitutionStats[];
	institutionsByYear: InstitutionYearStats[];
	collectionsByYear: TopicYearStats[];
	openAlexTopicsByYear: TopicYearStats[];
	availableYears: string[];
	itemTypes: ItemTypeStats[];
	yearDistribution: YearStats[];
	citationStats: CitationStats;
	creatorStats: CreatorStats;
	fieldCompleteness: FieldStats[];
	attachmentStats: AttachmentStats;
	authorCountries: AuthorCountryStats[];
	collaborationStats: CollaborationStats;
	authorStats: AuthorStats[];
	authorProductivityStats: AuthorProductivityStats;
	authorCollaborationStats: AuthorCollaborationStats;
	topPublishers: { publisher: string; count: number }[];
	topJournals: { journal: string; count: number }[];
	languageDistribution: { language: string; count: number }[];
	recentActivity: { date: string; count: number }[];
	topicStats: TopicStats[];
	topicOverview: TopicOverview;
	openAlexTopicStats: TopicStats[];
	openAlexTopicOverview: TopicOverview;
	citationsByYear: CitationYearStats[];
};

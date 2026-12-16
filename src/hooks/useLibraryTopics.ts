import { useLibraryConfig } from "@/context/LibraryConfigProvider";
import { useFilterValues } from "@/context/Providers";

/** Whether the library has topics to show: it uses them and some public record has one. */
export function useLibraryTopics() {
	const { topics } = useLibraryConfig();
	const values = useFilterValues();
	return topics.enabled && values.topics;
}

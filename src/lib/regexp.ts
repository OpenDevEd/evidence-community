export function escapePattern(text: string) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

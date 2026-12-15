/** Replace runs of whitespace and lone whitespace characters other than an ordinary space.
 * Most spaces in a paragraph already have the right value. */
export function collapseWhitespace(text: string) {
	return text.replace(/\s{2,}|[^\S ]/g, " ");
}

export function singleLine(text: string) {
	return collapseWhitespace(text).trim();
}

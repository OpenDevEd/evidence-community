// CSL assets are trusted generated syntax trees.
type StyleNode = {
	name: string;
	attrs: Record<string, string>;
	children: (StyleNode | string)[];
};

export type CitationUse = "card" | "numbered" | "unnumbered";

// One bibliography entry needs neither the in-text layout nor a sort order.
// Note-only styles still need their citation layout.
const cardSkips = new Set(["citation", "sort"]);

function isCitationNumber(node: StyleNode) {
	return node.attrs.variable === "citation-number" && ["text", "number", "label"].includes(node.name);
}

// The processor edits its input, so every render needs its own tree. For a
// single entry, leave out the numbering node and its punctuation as we copy.
export function copyCitationStyle(style: unknown, use: CitationUse): unknown {
	const root = style as StyleNode;
	const card = use === "card" && root.children.some((node) => typeof node !== "string" && node.name === "bibliography");
	const numbered = use === "numbered";
	let removed = false;
	const bibliographies: StyleNode[] = [];
	function copy(node: StyleNode): StyleNode {
		const next: StyleNode = { name: node.name, attrs: { ...node.attrs }, children: [] };
		if (!numbered && node.name === "bibliography") bibliographies.push(next);
		for (const child of node.children) {
			if (typeof child === "string") next.children.push(child);
			else if (card && cardSkips.has(child.name)) continue;
			else if (!numbered && isCitationNumber(child)) removed = true;
			else next.children.push(copy(child));
		}
		return next;
	}
	const tree = copy(root);
	if (removed)
		for (const node of bibliographies)
			delete node.attrs["second-field-align"];
	return tree;
}

/** One entry per distinct citation count, even for a topic with thousands of uncited papers. */
export class CitationTotals {
	private readonly frequencies = new Map<number, number>();
	items = 0;
	total = 0;

	add(citations: number, items = 1) {
		this.items += items;
		this.total += citations * items;
		if (citations <= 0) return;
		this.frequencies.set(citations, (this.frequencies.get(citations) ?? 0) + items);
	}

	get average() {
		return this.items ? this.total / this.items : 0;
	}

	/** At each threshold, both the citation count and the number of papers must reach h. */
	get hIndex() {
		let papers = 0;
		let h = 0;
		for (const citations of [...this.frequencies.keys()].sort((a, b) => b - a)) {
			if (citations <= h) break;
			papers += this.frequencies.get(citations)!;
			h = Math.max(h, Math.min(Math.floor(citations), papers));
		}
		return h;
	}
}

export function calculateHIndex(counts: readonly number[]) {
	const totals = new CitationTotals();
	for (const count of counts) totals.add(count);
	return totals.hIndex;
}

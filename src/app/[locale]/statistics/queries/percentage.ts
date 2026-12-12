export function percentage(part: number, total: number, digits = 2) {
	return total ? Number(((part / total) * 100).toFixed(digits)) : 0;
}

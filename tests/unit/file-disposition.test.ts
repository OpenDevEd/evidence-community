import { expect, it } from "vitest";
import { fileDisposition } from "@/lib/file-disposition";

it("offers an ASCII fallback and the Unicode name without allowing another response header", () => {
	const name = 'Müller - “Résultats” (2025) - R100033.pdf';
	const header = fileDisposition(name, "inline");
	expect(header).toMatch(/^inline; filename="[ -~]+"; filename\*=UTF-8''/u);
	expect(decodeURIComponent(header.split("UTF-8''")[1]!)).toBe(name);
	expect(fileDisposition('a"\r\nX: test.pdf', "attachment")).toMatch(/^attachment; filename="a___X: test.pdf"; filename\*=UTF-8''a%22%0D%0AX/u);
});

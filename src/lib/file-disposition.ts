/** Preserve Unicode names in filename* and keep the fallback safe in an HTTP quoted string. */
export function fileDisposition(name: string, mode: "inline" | "attachment") {
	const safe = name.replace(/[^ -~]|["\\/%]/gu, "_");
	const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16));
	return `${mode}; filename="${safe}"; filename*=UTF-8''${encoded}`;
}

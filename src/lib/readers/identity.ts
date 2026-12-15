/** The part of a session that a page can show. Never include an email or session details here. */
export type Reader = { id: string; name: string; image: string | null };

export function readerIdentity(id: string | undefined, name: string | undefined, image: string | null | undefined): Reader | null {
	return id === undefined || name === undefined ? null : { id, name, image: image ?? null };
}

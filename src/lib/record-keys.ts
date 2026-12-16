/** A record's key here: eight capitals and digits. */
export function isRecordKey(key: string) {
	return /^[A-Z0-9]{8}$/.test(key);
}

/**
 * A record's key on an earlier site at this community's address, from before it moved here: an OpenAlex work id or
 * that site's own number. `itemRedirect` names the record that took its place, when one did.
 */
export function isEarlierSiteRecordKey(key: string) {
	return /^(?:W\d{1,20}|\d{1,20})$/.test(key);
}

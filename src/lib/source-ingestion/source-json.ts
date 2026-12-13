import { z } from "zod";

const tooDeep = Symbol("tooDeep");

// Walk common JSON shapes once. On unfamiliar or invalid inputs, let the
// original schema decide and keep its diagnostics down to the array index.
export function snapshotSchema<T>(
	schema: z.ZodType<T>,
	read: (input: unknown) => T | undefined | typeof tooDeep,
): z.ZodType<T> {
	return z.transform((input, context) => {
		const value = read(input);
		if (value === tooDeep) {
			context.addIssue("Source JSON is circular or too deeply nested");
			return z.NEVER;
		}
		if (value !== undefined) return value;
		const parsed = schema.safeParse(input);
		if (parsed.success) return parsed.data;
		for (const issue of parsed.error.issues) context.addIssue({ ...issue });
		return z.NEVER;
	});
}

export type JsonValue =
	| boolean
	| null
	| number
	| string
	| JsonValue[]
	| { [key: string]: JsonValue };

function copyJsonArray(values: unknown[], depth: number) {
	const result: JsonValue[] = [];
	for (let i = 0; i < values.length; i++) {
		const copied = copyJson(values[i], depth);
		if (copied === undefined || copied === tooDeep) return copied;
		result.push(copied);
	}
	return result;
}

function copyJsonObject(value: unknown, depth: number) {
	if (!z.util.isPlainObject(value) || Object.getOwnPropertySymbols(value).length)
		return undefined;
	const result: Record<string, JsonValue> = {};
	for (const key of Object.keys(value)) {
		if (key === "__proto__") continue; // z.record omits this reserved key.
		const copied = copyJson(value[key], depth);
		if (copied === undefined || copied === tooDeep) return copied;
		result[key] = copied;
	}
	return result;
}

// A snapshot must stay detached from the adapter's objects. Pick the JSON type
// directly when copying it, instead of trying every schema in a union per value.
function copyJson(value: unknown, depth = 0): JsonValue | undefined | typeof tooDeep {
	if (value === null || typeof value === "string" || typeof value === "boolean")
		return value;
	if (typeof value === "number")
		return Number.isFinite(value) ? value : undefined;
	// Keep cyclic and deeply nested data away from the recursive fingerprint writer.
	if (depth >= 1024) return tooDeep;
	return Array.isArray(value) ? copyJsonArray(value, depth + 1) : copyJsonObject(value, depth + 1);
}

export const jsonValueSchema = snapshotSchema<JsonValue>(z.json(), copyJson);
export const jsonObjectSchema = z.record(z.string(), jsonValueSchema);

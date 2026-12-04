"use client";

import { Building03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { AuthorAvatar } from "@/components/authors/AuthorAvatar";
import type { AuthorProfile } from "@/lib/authors/profiles";
import { twMerge } from "@/lib/tw-merge";

/** A creator's picture: a profile's photo or a person, or a building for an organisation. `className` sizes, shapes and colours it. */
export function CreatorAvatar({
	profile,
	className,
	iconSize,
}: {
	profile: Pick<AuthorProfile, "name" | "photo" | "organisation">;
	className: string;
	iconSize: number;
}) {
	return profile.organisation ? (
		<span
			className={twMerge(
				"grid shrink-0 place-items-center bg-black/[0.045] text-black/45 dark:bg-white/[0.06] dark:text-white/50",
				className,
			)}
		>
			<HugeiconsIcon icon={Building03Icon} size={iconSize} aria-hidden />
		</span>
	) : (
		<AuthorAvatar
			src={profile.photo ?? undefined}
			name={profile.name}
			className={twMerge(
				"shrink-0 bg-black/[0.045] text-black/35 dark:bg-white/[0.06] dark:text-white/40",
				className,
			)}
		/>
	);
}

/** Where a creator from the index is: an organisation's city and country, or a person's institution. */
export const creatorPlace = (
	profile: Pick<AuthorProfile, "affiliation" | "organisation">,
) => profile.organisation?.place || profile.affiliation;

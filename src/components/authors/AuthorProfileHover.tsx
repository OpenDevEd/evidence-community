"use client";

import { useTranslations } from "next-intl";
import { HOVER_CARD_CLOSE_DELAY, HOVER_CARD_DELAY, Tooltip } from "@/components/nextui/Tooltip";
import { useReducedMotion } from "framer-motion";
import { CreatorAvatar } from "@/components/authors/CreatorAvatar";
import { useState, type ReactElement, type ReactNode } from "react";
import { ArrowUpRight01Icon, Building03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { Button } from "@/components/nextui/Button";

import type { AuthorProfile } from "@/lib/authors/profiles";

export function AuthorProfileHover({
	profile,
	placement,
	details,
	children,
}: {
	profile: AuthorProfile;
	placement: "left" | "top-start";
	/** Anything the page knows about this author that the profile does not. */
	details?: ReactNode;
	children: ReactElement;
}) {
	const t = useTranslations("topics");
	const tUI = useTranslations("ui");
	const [open, setOpen] = useState(false);
	const reducedMotion = useReducedMotion();
	return (
		<Tooltip
			color="default"
			isOpen={open}
			onOpenChange={setOpen}
			delay={HOVER_CARD_DELAY}
			closeDelay={HOVER_CARD_CLOSE_DELAY}
			placement={placement}
			offset={12}
			disableAnimation={Boolean(reducedMotion)}
			className="w-max min-w-64 max-w-[min(352px,calc(100vw-32px))] items-stretch overflow-hidden rounded-2xl border border-black/10 bg-card_light p-0 shadow-xl dark:border-white/10 dark:bg-card"
			content={
				<div className="w-full">
					<div className="p-5">
						<div className="flex items-center gap-3.5">
							<CreatorAvatar
								profile={profile}
								// The record sidebar's tile, larger.
								className="size-14 self-start rounded-2xl bg-accent/10 text-accent dark:bg-accent/10 dark:text-accent"
								iconSize={24}
							/>
							<div className="min-w-0">
								<h3 className="text-lg font-semibold leading-tight">
									{profile.name}
								</h3>
								{profile.headline && (
									<p className="mt-1 text-xs leading-relaxed text-black/55 dark:text-white/55">
										{profile.headline}
									</p>
								)}
								{profile.index && (
									<p className="mt-1 flex flex-wrap gap-x-3 text-xs tabular-nums text-black/55 dark:text-white/55">
										<span>
											<span className="font-semibold text-black/75 dark:text-white/80">
												{profile.index.papers.toLocaleString()}
											</span>{" "}
											{tUI("publicationsLowercase")}
										</span>
										<span>
											<span className="font-semibold text-black/75 dark:text-white/80">
												{profile.index.citations.toLocaleString()}
											</span>{" "}
											{tUI("citationsLowercase")}
										</span>
									</p>
								)}
							</div>
						</div>
						{(profile.affiliation || profile.organisation?.place) && (
							<p className="mt-4 flex items-center gap-2 text-xs font-medium text-black/70 dark:text-white/70">
								<HugeiconsIcon
									icon={Building03Icon}
									size={16}
									className="shrink-0 text-accent"
								/>
								{profile.affiliation || profile.organisation?.place}
							</p>
						)}
						{profile.bio && (
							<p className="mt-3 text-sm leading-relaxed text-black/60 dark:text-white/60">
								{profile.bio}
							</p>
						)}
						{details && <div className="mt-4">{details}</div>}
					</div>
					{/* Openscholar has pages for people, not organisations. */}
					{!profile.organisation && (
					<div className="border-t border-black/[0.07] bg-black/[0.025] p-3 dark:border-white/[0.07] dark:bg-white/[0.025]">
						<Button
							as="a"
							role="link"
							href={profile.url}
							target="_blank"
							rel="noopener noreferrer"
							size="md"
							variant="transparent"
							className="w-full justify-between px-2 text-sm font-medium"
							endContent={
								<HugeiconsIcon
									icon={ArrowUpRight01Icon}
									size={18}
								/>
							}
						>
							{t("viewOpenscholarProfile")}
						</Button>
					</div>
					)}
				</div>
			}
		>
			{children}
		</Tooltip>
	);
}

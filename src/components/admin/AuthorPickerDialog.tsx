"use client";

import { TruncatedText } from "@/components/nextui/TruncatedText";

import { useEffect, useId, useState } from "react";
import useSWR from "swr";
import { ModalContent, ModalHeader, ModalFooter } from "@nextui-org/react";
import { Spinner } from "@/components/nextui/Spinner";
import {
	Add01Icon,
	ArrowLeft01Icon,
	ArrowRight01Icon,
	ArrowUpRight01Icon,
	Building03Icon,
	Cancel01Icon,
	PencilIcon,
	Search01Icon,
	Tick01Icon,
	UserAdd01Icon,
	UserIcon,
	UserSearch01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import OpenScholar from "@/components/icons/OpenScholar";
import { AuthorAvatar } from "@/components/authors/AuthorAvatar";
import {
	CreatorAvatar,
	creatorPlace,
} from "@/components/authors/CreatorAvatar";
import { Button } from "@/components/nextui/Button";
import { Input } from "@/components/nextui/Input";
import DialogModal from "@/components/nextui/DialogModal";
import { useDebounce } from "@/hooks/useDebounce";
import {
	loadAuthorPage,
	createAuthorProfile,
	loadIndexCreators,
} from "./author-profile-catalog";
import { CountryFlag } from "@/components/statistics/CountryFlag";
import type { AuthorProfile } from "@/lib/authors/profiles";
import { AuthorAffiliation } from "./CreatorCard";

/** The cursor past a search's last page of profiles, while the index has more. */
const DONE = "done";

/** A bounded page of results. The source owns searching and paging. */
export function AuthorPickerDialog({
	open,
	onClose,
	onSelect,
	onManual,
	initialProfile,
}: {
	open: boolean;
	onClose: () => void;
	onSelect: (profile: AuthorProfile) => void;
	/** Adds the name typed as a manual entry, for someone Openscholar doesn't have. */
	onManual: (name: string) => void;
	initialProfile?: AuthorProfile;
}) {
	const state = useAuthorPicker({ open, onClose, initialProfile });
	const {
		nameId,
		search,
		query,
		changeSearch,
		cursors,
		setCursors,
		page,
		turnPage,
		selected,
		setSelected,
		creating,
		name,
		setName,
		saving,
		error,
		catalog,
		index,
		cursor,
		busy,
		close,
	} = state;
	return (
		<DialogModal
			isOpen={open}
			onOpenChange={(value) => {
				if (!value) close();
			}}
			size="3xl"
			scrollBehavior="inside"
			classNames={{
				base: "!max-w-[820px] overflow-hidden rounded-2xl",
				wrapper: "@container/modal-screen items-center",
			}}
		>
			<ModalContent className="creator-picker flex max-h-[calc(100dvh-32px)] flex-col">
				<ModalHeader
					aria-label={
						creating
							? "Create an author profile"
							: "Choose a creator"
					}
					className="dialog-header-wraps flex shrink-0 items-start gap-3 font-normal px-5 pb-4 pt-5 sm:px-6"
				>
					<span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent/[0.065]">
						<OpenScholar className="size-7" aria-hidden />
					</span>
					<div className="dialog-heading min-w-0 flex-1">
						<h2
							className="text-lg font-semibold"
							id="creator-picker-title"
						>
							{creating
								? "Create an author profile"
								: "Choose a creator"}
						</h2>
						<p className="mt-1 text-xs leading-relaxed text-black/50 dark:text-white/50">
							{creating
								? "Their profile gets a page on Openscholar. You can add their photo and details there later."
								: "Link a profile, or any person or organisation with papers on Openscholar."}
						</p>
					</div>
					<Button
						isIconOnly
						aria-label="Close author picker"
						variant="transparent"
						size="xs"
						onPress={close}
						isDisabled={saving}
						className="dialog-close size-8 shrink-0 rounded-lg text-black/50 dark:text-white/50"
					>
						<HugeiconsIcon icon={Cancel01Icon} size={18} />
					</Button>
				</ModalHeader>
				{creating ? (
					<div className="flex min-h-[360px] flex-col items-center justify-center gap-5 overflow-y-auto px-6 py-8">
						<AuthorAvatar
							name={name}
							className="w-20 h-20 rounded-2xl bg-black/[0.035] text-black/35 dark:bg-white/[0.05] dark:text-white/40"
						/>
						<div className="w-full max-w-sm space-y-2">
							<label
								htmlFor={nameId}
								className="block text-xs font-medium"
							>
								Full name
							</label>
							<Input
								color="filled"
								id={nameId}
								autoFocus
								aria-label="Full name"
								placeholder="Enter the author’s name"
								value={name}
								onValueChange={setName}
								classNames={{ inputWrapper: "h-11 rounded-xl" }}
							/>
						</div>
						{error && (
							<p role="alert" className="text-sm text-danger">
								{error}
							</p>
						)}
					</div>
				) : (
					<>
						<div className="shrink-0 px-5 pb-4 sm:px-6">
							<Input
								color="filled"
								autoFocus
								aria-label="Search Openscholar authors"
								maxLength={200}
								placeholder="Search people and organisations"
								value={search}
								onValueChange={changeSearch}
								startContent={
									<HugeiconsIcon
										icon={Search01Icon}
										size={18}
										className="shrink-0 text-black/40 dark:text-white/40"
									/>
								}
								endContent={
									busy ? (
										<Spinner
											size="sm"
											aria-label="Searching authors"
											classNames={{ wrapper: "size-4" }}
										/>
									) : search ? (
										<button
											type="button"
											aria-label="Clear author search"
											onClick={() => changeSearch("")}
										>
											<HugeiconsIcon
												icon={Cancel01Icon}
												size={15}
											/>
										</button>
									) : null
								}
								classNames={{
									inputWrapper: "h-11 min-h-11 rounded-xl",
									input: "text-sm",
								}}
							/>
						</div>
						<div className="grid min-h-0 flex-1 border-y border-black/[0.07] dark:border-white/[0.07] sm:grid-cols-[minmax(0,1fr)_280px]">
							<div className="flex min-h-0 min-w-0 flex-col">
								<div
									aria-label="Author search results"
									aria-busy={busy}
									className="h-[360px] min-h-40 overflow-y-auto overscroll-contain p-2 sm:h-[414px]"
								>
									<AuthorResults
										catalog={catalog}
										index={index}
										searching={query.trim() !== ""}
										profilesDone={cursor === DONE}
										busy={busy}
										selected={selected}
										onSelect={setSelected}
										typed={query.trim()}
										onCreate={() => {
											state.setCreating(true);
											state.setName(query.trim());
											state.setError("");
										}}
										onManual={() => onManual(query.trim())}
									/>
								</div>
								<div className="creator-picker-pager flex h-14 shrink-0 items-center justify-between gap-3 border-t border-black/[0.055] px-4 dark:border-white/[0.06]">
									<span
										className="text-xs tabular-nums text-black/50 dark:text-white/50"
										aria-live="polite"
									>
										Page{" "}
										<span className="font-semibold text-black/75 dark:text-white/75">
											{page + 1}
										</span>
									</span>
									<div className="flex items-center gap-1.5">
										<Button
											aria-label="Previous author page"
											size="xs"
											variant="transparent"
											className="h-8 min-w-0 gap-1 rounded-lg px-2"
											isDisabled={page === 0 || busy}
											onPress={() => turnPage(page - 1)}
											startContent={
												<HugeiconsIcon
													icon={ArrowLeft01Icon}
													size={14}
												/>
											}
										>
											Previous
										</Button>
										<Button
											aria-label="Next author page"
											size="xs"
											variant="transparent"
											className="h-8 min-w-0 gap-1 rounded-lg px-2"
											isDisabled={
												!(
													(cursor !== DONE &&
														catalog.data
															?.continueCursor) ||
													index.data?.more
												) || busy
											}
											onPress={() => {
												const next =
													(cursor !== DONE &&
														catalog.data
															?.continueCursor) ||
													DONE;
												{
													setCursors([
														...cursors.slice(
															0,
															page + 1,
														),
														next,
													]);
													turnPage(page + 1);
												}
											}}
											endContent={
												<HugeiconsIcon
													icon={ArrowRight01Icon}
													size={14}
												/>
											}
										>
											Next
										</Button>
									</div>
								</div>
							</div>
							<SelectedAuthorPreview selected={selected} />
						</div>
					</>
				)}
				<AuthorPickerFooter state={state} onSelect={onSelect} />
			</ModalContent>
		</DialogModal>
	);
}

const count = new Intl.NumberFormat("en");

/** An index author's numbers as their Openscholar page shows them: the value, with its name under it. */
function IndexStats({ stats }: { stats: NonNullable<AuthorProfile["index"]> }) {
	const items = [
		["Papers", stats.papers],
		["Citations", stats.citations],
		["h-index", stats.hIndex],
	] as const;
	const shown = stats.hIndex === null ? items.slice(0, 2) : items;
	return (
		<dl
			className={`mt-4 grid gap-1 ${shown.length === 3 ? "grid-cols-3" : "grid-cols-2"} rounded-xl bg-black/[0.03] p-1 dark:bg-white/[0.04]`}
		>
			{shown.map(([label, value]) => (
				<div
					key={label}
					className="flex flex-col-reverse rounded-lg bg-white px-2.5 py-2 dark:bg-white/[0.04]"
				>
					<dt className="text-[11px] text-black/45 dark:text-white/45">
						{label}
					</dt>
					<dd className="text-sm font-semibold tabular-nums text-black/80 dark:text-white/85">
						{value === null ? "None" : count.format(value)}
					</dd>
				</div>
			))}
		</dl>
	);
}

function PlaceLine({ profile }: { profile: AuthorProfile }) {
	const place = creatorPlace(profile);
	if (!place) return null;
	return (
		<p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-black/60 dark:text-white/60">
			<CountryFlag
				countryCode={profile.index?.country ?? ""}
				className="mt-0.5 h-3 w-4"
			/>
			<span className="min-w-0">{place}</span>
		</p>
	);
}

/** Their main topics, each a bar as long as its share of the first. */
function TopicBars({ topics }: { topics: { name: string; papers: number }[] }) {
	if (!topics.length) return null;
	const most = Math.max(1, ...topics.map((topic) => topic.papers));
	return (
		<ul aria-label="Main topics" className="mt-4 space-y-2">
			{topics.map((topic) => (
				<li key={topic.name} className="text-xs">
					<span className="flex items-baseline justify-between gap-3">
						<span className="min-w-0 truncate text-black/70 dark:text-white/70">
							{topic.name}
						</span>
						<span className="shrink-0 tabular-nums text-black/40 dark:text-white/40">
							{count.format(topic.papers)}
						</span>
					</span>
					<span className="mt-1 block h-1 overflow-hidden rounded-full bg-black/[0.05] dark:bg-white/[0.06]">
						<span
							className="block h-full rounded-full bg-accent/60"
							style={{ width: `${(topic.papers / most) * 100}%` }}
						/>
					</span>
				</li>
			))}
		</ul>
	);
}

function OrcidLine({ orcid }: { orcid: string }) {
	if (!orcid) return null;
	return (
		<p className="mt-4 flex items-center gap-1.5 break-all text-xs tabular-nums text-black/45 dark:text-white/45">
			<Orcid className="size-3.5 shrink-0" />
			<span className="font-medium text-black/65 dark:text-white/65">
				{orcid}
			</span>
		</p>
	);
}

/** What picking them does, and where to see more of them. */
function IndexNote({ profile }: { profile: AuthorProfile }) {
	const organisation = Boolean(profile.organisation);
	return (
		<>
			<p className="mt-5 text-xs leading-relaxed text-black/50 dark:text-white/50">
				{organisation
					? "Added as an organisation creator."
					: "No profile yet. This creator will link to their page on Openscholar, which lists their papers."}
			</p>
			{profile.url && (
				<a
					href={profile.url}
					target="_blank"
					rel="noopener noreferrer"
					className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
				>
					{organisation ? "Open its ROR record" : "Open their page"}
					<HugeiconsIcon icon={ArrowUpRight01Icon} size={13} />
				</a>
			)}
		</>
	);
}

function IndexAuthorPreview({
	author,
	stats,
}: {
	author: AuthorProfile;
	stats: NonNullable<AuthorProfile["index"]>;
}) {
	return (
		<>
			<CreatorAvatar
				profile={author}
				className="size-16 rounded-2xl"
				iconSize={28}
			/>
			<h3 className="mt-4 break-words text-lg font-semibold leading-snug">
				{author.name}
			</h3>
			<PlaceLine profile={author} />
			{/* OpenAlex's types, but not "other", which says nothing. */}
			{author.organisation?.type &&
				author.organisation.type !== "other" && (
					<span className="mt-3 inline-flex rounded-full bg-black/[0.045] px-2.5 py-1 text-[11px] font-medium capitalize text-black/60 dark:bg-white/[0.06] dark:text-white/65">
						{author.organisation.type}
					</span>
				)}
			<IndexStats stats={stats} />
			<TopicBars topics={stats.topics} />
			<OrcidLine orcid={author.orcid} />
			<IndexNote profile={author} />
		</>
	);
}

/** The green ORCID mark, so the identifier reads as ORCID's. */
function Orcid({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 256 256" aria-label="ORCID" className={className}>
			<circle cx="128" cy="128" r="128" fill="#A6CE39" />
			<path
				fill="#fff"
				d="M86.3 186.2H70.9V79.1h15.4v107.1zm22.6 0h41.6c39.6 0 57-28.3 57-53.6 0-27.5-21.5-53.6-56.8-53.6h-41.8v107.2zm15.4-93.3h24.5c34.9 0 42.9 26.5 42.9 39.7 0 21.5-13.7 39.7-43.7 39.7h-23.7V92.9zM88.7 56.8c0 5.5-4.5 10.1-10.1 10.1s-10.1-4.6-10.1-10.1c0-5.6 4.5-10.1 10.1-10.1s10.1 4.6 10.1 10.1z"
			/>
		</svg>
	);
}

function ProfilePreview({ profile }: { profile: AuthorProfile }) {
	return (
		<>
			<CreatorAvatar
				profile={profile}
				className="size-16 rounded-2xl"
				iconSize={28}
			/>
			<h3 className="mt-4 break-words text-lg font-semibold leading-snug">
				{profile.name}
			</h3>
			{profile.headline && (
				<p className="mt-2 text-xs leading-relaxed text-black/55 dark:text-white/55">
					{profile.headline}
				</p>
			)}
			<AuthorAffiliation
				affiliation={profile.affiliation}
				className="mt-4"
			/>
			{profile.bio && (
				<p className="mt-5 text-xs leading-6 text-black/60 dark:text-white/60">
					{profile.bio}
				</p>
			)}
			<OrcidLine orcid={profile.orcid} />
		</>
	);
}

function NoneSelected() {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-3 text-center">
			<HugeiconsIcon
				icon={UserIcon}
				size={30}
				className="text-black/20 dark:text-white/25"
			/>
			<p className="max-w-40 text-xs leading-relaxed text-black/45 dark:text-white/45">
				Select a creator to see who they are.
			</p>
		</div>
	);
}

function SelectedAuthorPreview({ selected }: { selected?: AuthorProfile }) {
	return (
		<aside
			aria-label="Selected author preview"
			className="hidden min-h-0 overflow-y-auto border-l border-black/[0.065] bg-black/[0.018] p-5 dark:border-white/[0.065] dark:bg-white/[0.015] sm:block"
		>
			{!selected ? (
				<NoneSelected />
			) : selected.index ? (
				<IndexAuthorPreview author={selected} stats={selected.index} />
			) : (
				<ProfilePreview profile={selected} />
			)}
		</aside>
	);
}

/** Under a result's name: where they are, with the country's flag for someone from the index. */
function ResultPlace({ profile }: { profile: AuthorProfile }) {
	if (!profile.index)
		return profile.affiliation || profile.headline ? (
			<TruncatedText
				text={profile.affiliation || profile.headline}
				className="mt-1 text-xs text-black/45 dark:text-white/45"
			/>
		) : null;
	const place = creatorPlace(profile);
	return (
		<span className="mt-1 flex min-w-0 items-center gap-1.5">
			{place && (
				<CountryFlag
					countryCode={profile.index.country}
					className="h-2.5 w-4"
				/>
			)}
			<TruncatedText
				text={place || "No place listed"}
				className="min-w-0 flex-1 text-xs text-black/45 dark:text-white/45"
			/>
		</span>
	);
}

function PaperCount({ papers }: { papers: number }) {
	return (
		<span className="shrink-0 text-right">
			<span className="block text-sm font-semibold tabular-nums text-black/70 dark:text-white/75">
				{count.format(papers)}
			</span>
			<span className="block text-[11px] text-black/40 dark:text-white/40">
				{papers === 1 ? "paper" : "papers"}
			</span>
		</span>
	);
}

function AuthorResult({
	profile,
	selected,
	busy,
	onSelect,
}: {
	profile: AuthorProfile;
	selected: boolean;
	busy: boolean;
	onSelect: (profile: AuthorProfile) => void;
}) {
	return (
		<button
			type="button"
			key={profile.id}
			aria-pressed={selected}
			disabled={busy}
			onClick={() => onSelect(profile)}
			className={`creator-picker-result flex min-h-[66px] w-full items-center gap-3 rounded-xl p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus ${selected ? "bg-accent/[0.085]" : "hover:bg-black/[0.03] dark:hover:bg-white/[0.035]"}`}
		>
			<CreatorAvatar
				profile={profile}
				className="size-10 self-start rounded-xl"
				iconSize={19}
			/>
			<span className="creator-picker-result-text min-w-0 flex-1">
				<TruncatedText
					text={profile.name}
					className="text-sm font-semibold text-black/80 dark:text-white/85"
				/>
				<ResultPlace profile={profile} />
			</span>
			<span className="flex shrink-0 items-center gap-3">
				{profile.index && <PaperCount papers={profile.index.papers} />}
				<span
					className={`grid size-5 shrink-0 place-items-center rounded-full ${selected ? "bg-accent text-white" : "border border-black/15 dark:border-white/15"}`}
				>
					{selected && (
						<HugeiconsIcon icon={Tick01Icon} size={13} aria-hidden />
					)}
				</span>
			</span>
		</button>
	);
}

/** One way to add someone Openscholar doesn't have, with what it does. */
function EmptyChoice({
	icon,
	title,
	detail,
	onPress,
}: {
	icon: typeof Add01Icon;
	title: string;
	detail: string;
	onPress: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onPress}
			className="group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-black/[0.035] focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus dark:hover:bg-white/[0.05]"
		>
			<HugeiconsIcon
				icon={icon}
				size={17}
				aria-hidden
				className="mt-0.5 shrink-0 self-start text-black/50 dark:text-white/55"
			/>
			<span className="min-w-0 flex-1">
				<span className="block text-sm font-medium">{title}</span>
				<span className="block text-xs text-black/45 dark:text-white/45">
					{detail}
				</span>
			</span>
			<HugeiconsIcon
				icon={ArrowRight01Icon}
				size={15}
				aria-hidden
				className="shrink-0 text-black/30 transition-colors group-hover:text-black/60 dark:text-white/30 dark:group-hover:text-white/60"
			/>
		</button>
	);
}

function ResultGroup({
	label,
	total,
	children,
}: {
	label: string;
	total?: number;
	children: React.ReactNode;
}) {
	return (
		<section aria-label={label} className="[&+&]:mt-3">
			<h3 className="flex items-baseline gap-2 px-3 pb-1 pt-2 text-xs font-medium text-black/50 dark:text-white/50">
				{label}
				{total !== undefined && (
					<span className="tabular-nums text-black/35 dark:text-white/35">
						{count.format(total)}
					</span>
				)}
			</h3>
			{children}
		</section>
	);
}

type ProfilePage = ReturnType<
	typeof useSWR<Awaited<ReturnType<typeof loadAuthorPage>>>
>;
type IndexPage = ReturnType<
	typeof useSWR<Awaited<ReturnType<typeof loadIndexCreators>>>
>;

/** A name nobody on Openscholar has: the two ways to add them anyway, each saying what it does. */
function NoMatch({
	typed,
	onCreate,
	onManual,
}: {
	typed: string;
	onCreate: () => void;
	onManual: () => void;
}) {
	return (
		<>
			<HugeiconsIcon
				icon={Search01Icon}
				size={28}
				className="text-black/30 dark:text-white/30"
			/>
			<p className="text-sm font-medium">
				No one by that name on Openscholar
			</p>
			<p className="max-w-72 text-xs leading-relaxed text-black/50 dark:text-white/50">
				Check the spelling, or add {typed} yourself.
			</p>
			<div className="mt-2 w-full max-w-sm rounded-xl bg-white p-1 text-left dark:bg-white/[0.04]">
				<EmptyChoice
					icon={UserAdd01Icon}
					title="Create a profile"
					detail="Their own page on Openscholar"
					onPress={onCreate}
				/>
				<EmptyChoice
					icon={PencilIcon}
					title="Add to this record only"
					detail="Exactly as typed, nothing on Openscholar"
					onPress={onManual}
				/>
			</div>
		</>
	);
}

function SearchPrompt() {
	return (
		<>
			<HugeiconsIcon
				icon={UserSearch01Icon}
				size={28}
				className="text-black/30 dark:text-white/30"
			/>
			<p className="text-sm font-medium">Search for a creator</p>
			<p className="max-w-64 text-xs leading-relaxed text-black/50 dark:text-white/50">
				Type a name to find people and organisations with papers on
				Openscholar.
			</p>
		</>
	);
}

function RetryLine({ text, onRetry }: { text: string; onRetry: () => void }) {
	return (
		<>
			<p className="text-sm text-black/60 dark:text-white/60">{text}</p>
			<Button size="sm" onPress={onRetry}>
				Try again
			</Button>
		</>
	);
}

/** An empty list: still searching, a failed search, a name nobody has, or nothing typed yet. */
function NoResults({
	busy,
	index,
	typed,
	onCreate,
	onManual,
}: {
	busy: boolean;
	index: IndexPage;
	typed: string;
	onCreate: () => void;
	onManual: () => void;
}) {
	const body = busy ? (
		<Spinner size="sm" aria-label="Loading author profiles" />
	) : typed && index.error ? (
		<RetryLine
			text="Could not search Openscholar."
			onRetry={() => void index.mutate()}
		/>
	) : typed ? (
		<NoMatch typed={typed} onCreate={onCreate} onManual={onManual} />
	) : (
		<SearchPrompt />
	);
	return (
		<div className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center">
			{body}
		</div>
	);
}

/** People and organisations from the index; a failed search says so in their place and can be tried again. */
function IndexGroups({
	index,
	people,
	organisations,
	rows,
}: {
	index: IndexPage;
	people: AuthorProfile[];
	organisations: AuthorProfile[];
	rows: (list: AuthorProfile[]) => React.ReactNode;
}) {
	if (index.error)
		return (
			<FailedGroup
				label="People and organisations"
				text="Could not search Openscholar."
				onRetry={() => void index.mutate()}
			/>
		);
	return (
		<>
			{organisations.length > 0 && (
				<ResultGroup
					label="Organisations"
					total={index.data?.organisationCount}
				>
					{rows(organisations)}
				</ResultGroup>
			)}
			{people.length > 0 && (
				<ResultGroup label="People" total={index.data?.peopleCount}>
					{rows(people)}
				</ResultGroup>
			)}
		</>
	);
}

/** The results to list, and whether a failed profile search is all there is to show. */
function resultLists(
	catalog: ProfilePage,
	index: IndexPage,
	searching: boolean,
	profilesDone: boolean,
) {
	const profiles = profilesDone ? [] : (catalog.data?.profiles ?? []);
	const { people, organisations } = indexResults(index, profiles, searching);
	const fromIndex = people.length + organisations.length;
	// Profiles that failed to load don't hide the people and organisations the index found.
	const profilesFailed = Boolean(catalog.error) && !profilesDone;
	return {
		profiles,
		people,
		organisations,
		profilesFailed,
		onlyFailure: profilesFailed && !fromIndex,
		empty: !profiles.length && !fromIndex,
	};
}

/** What the index found for a name, less anyone a listed profile already links: they show as that profile. */
function indexResults(
	index: IndexPage,
	profiles: AuthorProfile[],
	searching: boolean,
) {
	if (!searching) return { people: [], organisations: [] };
	const linked = new Set(profiles.map((profile) => profile.openalex));
	return {
		people: (index.data?.people ?? []).filter(
			(person) => !linked.has(person.id),
		),
		organisations: index.data?.organisations ?? [],
	};
}

function AuthorResults({
	catalog,
	index,
	searching,
	profilesDone,
	busy,
	selected,
	onSelect,
	typed,
	onCreate,
	onManual,
}: {
	typed: string;
	onCreate: () => void;
	onManual: () => void;
	catalog: ProfilePage;
	index: IndexPage;
	searching: boolean;
	profilesDone: boolean;
	busy: boolean;
	selected?: AuthorProfile;
	onSelect: (profile: AuthorProfile) => void;
}) {
	const {
		profiles,
		people,
		organisations,
		profilesFailed,
		onlyFailure,
		empty,
	} = resultLists(catalog, index, searching, profilesDone);
	const rows = (list: AuthorProfile[]) => (
		<ResultRows
			list={list}
			selected={selected}
			busy={busy}
			onSelect={onSelect}
		/>
	);
	const status = resultStatus({
		catalogFailed: onlyFailure,
		empty,
		retryCatalog: () => void catalog.mutate(),
		noResults: (
			<NoResults
				busy={busy}
				index={index}
				typed={typed}
				onCreate={onCreate}
				onManual={onManual}
			/>
		),
	});
	if (status) return status;
	if (!searching) return rows(profiles);
	return (
		<GroupedResults
			profilesFailed={profilesFailed}
			retryProfiles={() => void catalog.mutate()}
			busy={busy}
			profiles={profiles}
			index={index}
			people={people}
			organisations={organisations}
			rows={rows}
		/>
	);
}

/** What shows instead of results: the profiles failed to load, or nothing matched. Null when there are results. */
function resultStatus({
	catalogFailed,
	empty,
	retryCatalog,
	noResults,
}: {
	catalogFailed: boolean;
	empty: boolean;
	retryCatalog: () => void;
	noResults: React.ReactNode;
}) {
	if (catalogFailed)
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center">
				<RetryLine
					text="Could not load authors."
					onRetry={retryCatalog}
				/>
			</div>
		);
	return empty ? noResults : null;
}

function ResultRows({
	list,
	selected,
	busy,
	onSelect,
}: {
	list: AuthorProfile[];
	selected?: AuthorProfile;
	busy: boolean;
	onSelect: (profile: AuthorProfile) => void;
}) {
	return list.map((profile) => (
		<AuthorResult
			key={profile.id}
			profile={profile}
			selected={selected?.id === profile.id}
			busy={busy}
			onSelect={onSelect}
		/>
	));
}

/** A group whose search failed, in the group's place, with a way to try it again. */
function FailedGroup({
	label,
	text,
	onRetry,
}: {
	label: string;
	text: string;
	onRetry: () => void;
}) {
	return (
		<ResultGroup label={label}>
			<div className="flex items-center justify-between gap-3 px-3 py-2 text-xs text-black/55 dark:text-white/55">
				{text}
				<Button size="xs" variant="transparent" onPress={onRetry}>
					Try again
				</Button>
			</div>
		</ResultGroup>
	);
}

function GroupedResults({
	profilesFailed,
	retryProfiles,
	busy,
	profiles,
	index,
	people,
	organisations,
	rows,
}: {
	profilesFailed: boolean;
	retryProfiles: () => void;
	busy: boolean;
	profiles: AuthorProfile[];
	index: IndexPage;
	people: AuthorProfile[];
	organisations: AuthorProfile[];
	rows: (list: AuthorProfile[]) => React.ReactNode;
}) {
	return (
		<div
			className={`transition-opacity duration-150 ${busy ? "pointer-events-none opacity-50" : ""}`}
		>
			{profilesFailed ? (
				<FailedGroup
					label="Profiles"
					text="Could not load profiles."
					onRetry={retryProfiles}
				/>
			) : (
				profiles.length > 0 && (
					<ResultGroup label="Profiles">{rows(profiles)}</ResultGroup>
				)
			)}
			<IndexGroups
				index={index}
				people={people}
				organisations={organisations}
				rows={rows}
			/>
		</div>
	);
}

/** A page of profiles, until the last one; the index may have pages after it. */
function useProfilePage(
	enabled: boolean,
	query: string,
	cursor: string | null,
) {
	return useSWR(
		enabled && cursor !== DONE ? ["author-catalog", query, cursor] : null,
		() => loadAuthorPage({ search: query, cursor }),
		{
			keepPreviousData: true,
			revalidateOnFocus: false,
			errorRetryCount: 1,
		},
	);
}

/** Everyone with papers on Openscholar for a name typed, a page at a time; profiles come first, these after. */
function useIndexCreators(enabled: boolean, query: string, page: number) {
	return useSWR(
		enabled && query.trim() ? ["author-index", query, page] : null,
		() => loadIndexCreators({ search: query, page }),
		{
			keepPreviousData: true,
			revalidateOnFocus: false,
			errorRetryCount: 1,
		},
	);
}

function useAuthorPicker({
	open,
	onClose,
	initialProfile,
}: {
	open: boolean;
	onClose: () => void;
	initialProfile?: AuthorProfile;
}) {
	const nameId = useId();
	const [search, setSearch] = useState("");
	const [query, setQuery] = useState("");
	const [cursors, setCursors] = useState<(string | null)[]>([null]);
	const [page, setPage] = useState(0);
	const [applySearch, , cancelSearch] = useDebounce((value: string) => {
		setQuery(value);
		setPage(0);
		setCursors([null]);
	}, 250);
	useEffect(() => cancelSearch, [cancelSearch]);
	const [selected, setSelected] = useState(initialProfile);
	const {
		creating,
		setCreating,
		name,
		setName,
		saving,
		setSaving,
		error,
		setError,
	} = useAuthorCreation();
	const cursor = cursors[page] ?? null;
	const searching = open && !creating;
	const catalog = useProfilePage(searching, query, cursor);
	const index = useIndexCreators(searching, query, page);
	// A selection on another page would be out of sight, so a new page starts with none, as a new search does.
	const turnPage = (next: number) => {
		setSelected(undefined);
		setPage(next);
	};
	const changeSearch = (value: string) => {
		setSelected(undefined);
		setSearch(value);
		applySearch(value);
	};
	const busy = search !== query || catalog.isValidating || index.isValidating;
	const close = () => {
		if (!saving) onClose();
	};
	return {
		nameId,
		search,
		query,
		changeSearch,
		cursors,
		setCursors,
		cursor,
		page,
		turnPage,
		selected,
		setSelected,
		creating,
		setCreating,
		name,
		setName,
		saving,
		setSaving,
		error,
		setError,
		catalog,
		index,
		busy,
		close,
	};
}

function AuthorPickerFooter({
	state,
	onSelect,
}: {
	state: ReturnType<typeof useAuthorPicker>;
	onSelect: (profile: AuthorProfile) => void;
}) {
	const {
		creating,
		setCreating,
		name,
		setName,
		search,
		saving,
		setSaving,
		setError,
		selected,
		busy,
		close,
	} = state;
	return (
		<ModalFooter className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
			<Button
				size="sm"
				variant="transparent"
				className="h-9 min-w-0 gap-1.5 rounded-xl px-2 text-xs text-black/60 dark:text-white/60"
				isDisabled={saving}
				onPress={() => {
					setCreating(!creating);
					setName(search);
					setError("");
				}}
				startContent={
					<HugeiconsIcon
						icon={creating ? ArrowLeft01Icon : Add01Icon}
						size={15}
					/>
				}
			>
				{creating ? "Back to search" : "Create profile"}
			</Button>
			<div className="creator-picker-actions ml-auto flex items-center gap-2">
				<Button
					size="sm"
					variant="transparent"
					className="h-9 rounded-xl text-xs"
					isDisabled={saving}
					onPress={close}
				>
					Cancel
				</Button>
				<Button
					size="sm"
					color="accent"
					className="h-9 gap-1.5 rounded-xl text-xs font-medium"
					isLoading={saving}
					isDisabled={creating ? !name.trim() : !selected || busy}
					startContent={
						<HugeiconsIcon
							icon={creating ? Add01Icon : Tick01Icon}
							size={15}
						/>
					}
					onPress={async () => {
						if (!creating) {
							if (selected && !busy) onSelect(selected);
							return;
						}
						setSaving(true);
						setError("");
						try {
							onSelect(await createAuthorProfile(name.trim()));
						} catch (error) {
							setError(
								error instanceof Error
									? error.message
									: "Could not create the profile.",
							);
						} finally {
							setSaving(false);
						}
					}}
				>
					{creating
						? "Create and use profile"
						: selected?.organisation
							? "Use organisation"
							: "Use author"}
				</Button>
			</div>
		</ModalFooter>
	);
}

function useAuthorCreation() {
	const [creating, setCreating] = useState(false);
	const [name, setName] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	return {
		creating,
		setCreating,
		name,
		setName,
		saving,
		setSaving,
		error,
		setError,
	};
}

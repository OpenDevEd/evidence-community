"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import useSWR, { useSWRConfig } from "swr";
import { useTranslations } from "next-intl";
import { DropdownItem, DropdownMenu, DropdownTrigger, ModalBody, ModalContent } from "@nextui-org/react";
import {
	Add01Icon,
	ArrowDown01Icon,
	ArrowUpRight01Icon,
	BookBookmark01Icon,
	Cancel01Icon,
	Search01Icon,
	SortingAZ01Icon,
	SquareLock01Icon,
	Tick02Icon,
	TimeQuarterPassIcon,
} from "@hugeicons/core-free-icons";

import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { Button } from "@/components/nextui/Button";
import DialogModal from "@/components/nextui/DialogModal";
import GenericHeader from "@/components/features/modals/GenericHeader";
import { Dropdown } from "@/components/nextui/Dropdown";
import { Input } from "@/components/nextui/Input";
import { Tooltip } from "@/components/nextui/Tooltip";
import { TruncatedText } from "@/components/nextui/TruncatedText";
import { toast } from "@/components/layout/Toast";
import { ReaderAvatar, readerDisplayName } from "@/components/layout/navbar/UserMenu";
import { CoverStack } from "@/components/features/collections/CoverStack";
import { ListPager } from "@/components/features/collections/ListPager";
import { MemberFaces } from "@/components/features/collections/CollectionPeople";
import { useDebounce } from "@/hooks/useDebounce";
import { useReaderAccount } from "@/components/layout/navbar/ReaderSession";
import { useRefreshReaderData } from "@/hooks/useReaderData";
import { Link } from "@/i18n/routing";
import { twMerge } from "@/lib/tw-merge";
import { READER_COLLECTION_NAME_LIMIT } from "@/lib/readers/collection-limits";
import type { CollectionsPage, PickerCollection } from "@/lib/readers/data";
import { PICKER_COLLECTIONS_PER_PAGE, pickerCollectionsKey } from "@/lib/readers/collection-pages";
import { fetcher, setter } from "@/lib/utils";

type Sort = "recent" | "name";

const SORT_ICONS = { recent: TimeQuarterPassIcon, name: SortingAZ01Icon } as const;

/**
 * A page of the collections a record can go into, read from the server: the reader's own, newest first, then the ones
 * shared with them that they edit, or all of them by name. While the next page is on its way, the last one stays.
 */
function usePickerPage(itemKey: string | undefined, search: string, sort: Sort, page: number) {
	const reader = useReaderAccount();
	const viewer = reader?.id ?? null;
	const { data, isLoading } = useSWR<CollectionsPage<PickerCollection>>(reader ? pickerCollectionsKey({ viewer, search, sort, page, itemKey }) : null, fetcher, {
		keepPreviousData: true,
		revalidateOnFocus: false,
	});
	// The page the picker opened on says how many collections there are to choose from, which sizes the list whatever a search finds.
	const { data: first } = useSWR<CollectionsPage<PickerCollection>>(reader ? firstPickerPageKey(viewer, itemKey) : null, fetcher, { revalidateOnFocus: false });
	const choices = first?.total ?? 0;
	const { rows, pages, total, page: served } = data ?? { rows: [], pages: 1, total: 0, page };
	return {
		loaded: data !== undefined,
		rows,
		waiting: isLoading,
		openedWith: Math.min(choices, PICKER_COLLECTIONS_PER_PAGE),
		paged: choices > PICKER_COLLECTIONS_PER_PAGE,
		// While the asked page is on its way, the pager already shows it.
		pager: { page: isLoading ? page : served, pages, total },
	};
}

const firstPickerPageKey = (viewer: string | null, itemKey: string | undefined) => pickerCollectionsKey({ viewer, search: "", sort: "recent", page: 1, itemKey });

/** First pages being read ahead, so reaching for a button and then pressing it read the page once. */
const readingAhead = new Map<string, Promise<void>>();

/**
 * Reads the picker's first page ahead as the reader reaches for the button that opens it, and opens the picker once
 * that page is in, so it opens with its rows. A failed read opens it anyway, and the picker reads the page again.
 */
export function usePickerAhead(itemKey: string | undefined) {
	const reader = useReaderAccount();
	const { cache, mutate } = useSWRConfig();
	const key = firstPickerPageKey(reader?.id ?? null, itemKey);
	// Into the cache, so the picker's first frame has it; the picker reads it again as it opens.
	const read = () => {
		if (cache.get(key)?.data) return Promise.resolve();
		const reading =
			readingAhead.get(key) ??
			mutate(key, fetcher(key), { revalidate: false })
				.then(
					() => undefined,
					() => undefined,
				)
				.finally(() => readingAhead.delete(key));
		readingAhead.set(key, reading);
		return reading;
	};
	return { warm: () => void read(), open: (open: () => void) => void read().then(open) };
}

async function post(path: string, body: object) {
	const response = await fetch(`/api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()) as { id?: string };
}

type PickerTarget = {
	itemKey: string | undefined;
	revalidateResults?: () => unknown;
	/** The collection the list behind shows, if any. */
	collectionId?: string;
	linksInNewTab?: boolean;
};

/** A long list has many pickers. Mount each on its first opening, then keep it for its closing animation. */
export function useCollectionPicker(target: PickerTarget) {
	const reader = useReaderAccount();
	const [picker, setPicker] = useState<{ viewer: string; open: boolean }>();
	// A picker can outlive its button in a chat. Drop its last page when its reader leaves.
	if (picker && picker.viewer !== reader?.id) setPicker(undefined);
	const change = (open: boolean) => {
		if (reader) setPicker({ viewer: reader.id, open });
	};
	return {
		open: () => change(true),
		dialog: picker && picker.viewer === reader?.id ? <CollectionPickerDialog {...target} isOpen={picker.open} onOpenChange={change} /> : null,
	};
}

/**
 * The collections a record goes into, as a dialog. `linksInNewTab` opens a collection in a new tab, for a dialog
 * opened over the chat, which a page change would close.
 */
function CollectionPickerDialog({
	itemKey,
	isOpen,
	onOpenChange,
	revalidateResults,
	collectionId,
	linksInNewTab = false,
}: PickerTarget & { isOpen: boolean; onOpenChange: (isOpen: boolean) => void }) {
	const onClose = () => onOpenChange(false);
	const refresh = useRefreshReaderData();
	const t = useTranslations("ui");
	// Puts the record in the collection or takes it out. Taking it out of the collection this list shows closes the picker, as the record leaves the list behind it.
	const onCollectionSelect = async (pressedCollectionId: string, heldRecord: boolean) => {
		if (!itemKey) return;
		const willClose = pressedCollectionId === collectionId && heldRecord;
		const response = await setter(`/reader/collections/${pressedCollectionId}/items`, { arg: { itemKey } });
		if (!response.ok) throw new Error(`Collection change failed with HTTP ${response.status}`);
		await Promise.allSettled([revalidateResults?.(), refresh()]);
		if (willClose) onClose();
	};

	return (
		// On wider screens it hangs from a fixed top, so a page of fewer rows or a new collection grows it downward.
		<DialogModal
			size="lg"
			classNames={{ wrapper: "sm:items-start", base: "sm:mt-[12vh]" }}
			isOpen={isOpen}
			onOpenChange={onOpenChange}
		>
			<ModalContent>
				<GenericHeader onClose={onClose}>
					{t("selectCollection")}
				</GenericHeader>
				<ModalBody className="px-6 pb-6 pt-0">
					<CollectionPicker itemKey={itemKey} onToggle={onCollectionSelect} linksInNewTab={linksInNewTab} />
				</ModalBody>
			</ModalContent>
		</DialogModal>
	);
}

/**
 * Where a record goes into collections: a search and a sort, a row that makes
 * a new collection with the record already in it, then the collections a page
 * at a time from the server. Each row toggles the record in or out and has its
 * own button to open the collection.
 */
function CollectionPicker({
	itemKey,
	onToggle,
	linksInNewTab = false,
}: {
	/** The record; until it is known the rows can't be pressed. */
	itemKey: string | undefined;
	/** Puts the record in a collection or takes it out, told whether the collection held it. */
	onToggle: (collectionId: string, heldRecord: boolean) => Promise<void>;
	/** Opens a collection in a new tab, where the picker sits over something a page change would close. */
	linksInNewTab?: boolean;
}) {
	const t = useTranslations("ui");
	const refresh = useRefreshReaderData();
	const [sort, setSort] = useState<Sort>("recent");
	const [page, setPage] = useState(1);
	const query = usePickerSearch(() => setPage(1));
	const { draft, search } = query;
	// Collections made here since the picker opened, which slide open.
	const [made, setMade] = useState<ReadonlySet<string>>(new Set());
	const shown = usePickerPage(itemKey, search, sort, page);
	const { pending, toggle } = usePendingToggles(onToggle, shown.rows);

	// Only making the collection can fail the row: once it exists, the row closes whatever else fails, so it isn't made twice.
	const create = async (name: string) => {
		const created = await post("/reader/collections", { name, description: null, private: true });
		const id = created.id;
		if (id) setMade((ids) => new Set(ids).add(id));
		if (itemKey && id) await post(`/reader/collections/${id}/items`, { itemKey }).catch(() => toast({ type: "error", title: t("collectionSaveFailed") }));
		query.clear();
		setSort("recent");
		setPage(1);
		await refresh().catch((error: unknown) => console.error("Reloading the reader's collections failed", error));
	};

	return (
		<div className="flex flex-col gap-4">
			<PickerControls
				search={draft}
				onSearch={query.type}
				sort={sort}
				onSort={setSort}
			/>
			{/* It opens to its height once the first page is in, if the picker opened before it. */}
			<div className={twMerge("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none", shown.loaded ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
				<div className="min-h-0 overflow-hidden">
					<ul className="flex flex-col">
						<NewCollectionRow initialName={draft.trim()} onCreate={create} disabled={!itemKey} />
						{/* As many rows as it opened with, or one for a search's answer, so what a search finds never shrinks it. */}
						<li className="flex flex-col" style={{ minHeight: `${Math.max(shown.openedWith, draft.trim() ? 1 : 0) * 4}rem` }}>
							<ul inert={shown.waiting || undefined} className={twMerge("flex flex-col transition-opacity duration-150 motion-reduce:transition-none", shown.waiting && "opacity-50")}>
								{shown.rows.map((collection) => (
									<PickerRow
										key={collection.id}
										collection={collection}
										entering={made.has(collection.id)}
										pending={pending.get(collection.id)}
										disabled={!itemKey}
										linksInNewTab={linksInNewTab}
										onToggle={(heldRecord) => void toggle(collection.id, heldRecord)}
									/>
								))}
								<NothingFound total={shown.loaded ? shown.pager.total : undefined} search={search} />
							</ul>
						</li>
					</ul>
				</div>
			</div>
			{/* The pages keep their place while a search finds only one. */}
			{shown.paged ? (
				<div className="h-8">
					<ListPager {...shown.pager} perPage={PICKER_COLLECTIONS_PER_PAGE} onChange={setPage} />
				</div>
			) : null}
		</div>
	);
}

/** What the reader types in the search, and the search the server is asked for once they pause, which starts from page one. */
function usePickerSearch(onSearch: () => void) {
	const [draft, setDraft] = useState("");
	const [search, setSearch] = useState("");
	const [searchSoon, , cancelSearch] = useDebounce((value: string) => {
		setSearch(value);
		onSearch();
	}, 250);
	return {
		draft,
		search,
		type: (value: string) => {
			setDraft(value);
			searchSoon(value);
		},
		clear: () => {
			cancelSearch();
			setDraft("");
			setSearch("");
		},
	};
}

/** A pressed row: what it showed when pressed, what it shows now, and whether its change is still saving. */
type PendingToggle = { from: boolean; to: boolean; saving: boolean };

/**
 * Toggling the record in a collection, one row at a time. A pressed row shows its new state at once and keeps it
 * until the reloaded list shows it too: a reload can lag behind the save, as one save's reload is dropped when
 * another starts. A failed change goes back and says so.
 */
function usePendingToggles(onToggle: (collectionId: string, heldRecord: boolean) => Promise<void>, rows: readonly PickerCollection[]) {
	const t = useTranslations("ui");
	const [pending, setPending] = useState<ReadonlyMap<string, PendingToggle>>(new Map());
	// Once the list shows a saved change, the list has it: a later change from elsewhere then shows as it is.
	const settled = settledToggles(rows, pending);
	if (settled.length > 0) {
		setPending((current) => {
			const next = new Map(current);
			for (const id of settled) next.delete(id);
			return next;
		});
	}
	const update = (collectionId: string, row: PendingToggle | undefined) =>
		setPending((rows) => {
			const next = new Map(rows);
			if (row) next.set(collectionId, row);
			else next.delete(collectionId);
			return next;
		});
	const toggle = async (collectionId: string, heldRecord: boolean) => {
		const row = { from: heldRecord, to: !heldRecord };
		update(collectionId, { ...row, saving: true });
		try {
			await onToggle(collectionId, heldRecord);
			update(collectionId, { ...row, saving: false });
		} catch (error) {
			console.error(error);
			toast({ type: "error", title: t("collectionSaveFailed") });
			update(collectionId, undefined);
		}
	};
	return { pending, toggle };
}

/** The saved toggles the list now shows. */
export function settledToggles(rows: readonly { id: string; holdsRecord: boolean }[], pending: ReadonlyMap<string, PendingToggle>) {
	return rows.filter((row) => {
		const toggle = pending.get(row.id);
		return toggle !== undefined && !toggle.saving && row.holdsRecord === toggle.to;
	}).map((row) => row.id);
}

/** What a row shows: a pressed row's new state while it saves, and after, until the list it is read from catches up. */
export function shownChecked(holdsRecord: boolean, pending: PendingToggle | undefined) {
	return pending && (pending.saving || holdsRecord === pending.from) ? pending.to : holdsRecord;
}

/** Said in place of the rows when a search found none of the reader's collections. */
function NothingFound({ total, search }: { total: number | undefined; search: string }) {
	const t = useTranslations("ui");
	if (total !== 0 || !search.trim()) return null;
	return <li className="flex h-16 items-center px-3 text-small text-black/50 dark:text-white/50">{t("noMatchingCollections")}</li>;
}

/** The search, and the sort beside it. */
function PickerControls({ search, onSearch, sort, onSort }: { search: string; onSearch: (value: string) => void; sort: Sort; onSort: (sort: Sort) => void }) {
	const t = useTranslations("ui");
	const sortLabel = (option: Sort) => (option === "recent" ? t("sortRecent") : t("sortName"));
	return (
		// Where the two don't fit side by side (a phone at large text: the sort ran out of the dialog at 320 and 360px and
		// 200%), the sort takes the next line, on the right.
		<div className="flex flex-wrap gap-2">
			<Input
				aria-label={t("searchCollections")}
				placeholder={t("searchCollections")}
				value={search}
				onValueChange={onSearch}
				isClearable
				clearButtonLabel={t("clearSearch")}
				startContent={<HugeiconsIcon icon={Search01Icon} className="size-5 shrink-0 text-black/40 dark:text-white/40" aria-hidden />}
				classNames={{ base: "min-w-24 flex-1" }}
			/>
			<Dropdown placement="bottom-end">
				<DropdownTrigger>
					<Button
						aria-label={t("sortCollections", { sort: sortLabel(sort) })}
						startContent={<HugeiconsIcon icon={SORT_ICONS[sort]} className="size-5 shrink-0" aria-hidden />}
						endContent={<HugeiconsIcon icon={ArrowDown01Icon} className="size-4 opacity-60" aria-hidden />}
						className="ms-auto h-auto min-h-10 min-w-0 shrink-0 gap-2 self-stretch px-3 font-medium"
					>
						{/* On a phone the icon says it, so the search keeps its width. */}
						<span className="max-sm:hidden">{sortLabel(sort)}</span>
					</Button>
				</DropdownTrigger>
				<DropdownMenu aria-label={t("sortCollections", { sort: "" })} onAction={(key) => onSort(key as Sort)}>
					{(["recent", "name"] as const).map((option) => (
						<DropdownItem
							key={option}
							startContent={<HugeiconsIcon icon={SORT_ICONS[option]} className="size-5 shrink-0" aria-hidden />}
							endContent={option === sort ? <HugeiconsIcon icon={Tick02Icon} className="size-4 shrink-0 text-accent" aria-hidden /> : null}
						>
							{sortLabel(option)}
						</DropdownItem>
					))}
				</DropdownMenu>
			</Dropdown>
		</div>
	);
}

/**
 * The first row: New collection, which becomes a name field in place. The
 * collection is made private, as one made on the profile is, with the record
 * already in it.
 */
function NewCollectionRow({
	initialName,
	onCreate,
	disabled,
}: {
	initialName: string;
	onCreate: (name: string) => Promise<void>;
	/** The record isn't known yet, so a collection can't be made with it in. */
	disabled: boolean;
}) {
	const t = useTranslations("ui");
	const [editing, setEditing] = useState(false);
	const [name, setName] = useState("");
	const [saving, setSaving] = useState(false);
	const row = useRef<HTMLLIElement>(null);
	// Focus moves to the name field and back to New collection by hand, as the row swaps them. The field's own autoFocus
	// waited a frame after Enter on New collection, and by then the dialog had sent focus to Close: the typed name was
	// lost, and the next space or Enter closed the dialog. Cancel, Escape and Create sent it to Close too.
	const edit = (on: boolean) => {
		flushSync(() => setEditing(on));
		row.current?.querySelector<HTMLElement>(on ? "input" : "button")?.focus();
	};
	const tile = (
		<span aria-hidden className="new-collection-tile flex h-[3.25rem] w-[4.5rem] shrink-0 items-center justify-center">
			<span className="flex aspect-[3/4] w-9 items-center justify-center rounded-md border-2 border-dashed border-accent/50 text-accent">
				<HugeiconsIcon icon={Add01Icon} className="size-4" />
			</span>
		</span>
	);
	if (!editing) {
		return (
			<li ref={row} className="@container/new-collection">
				<button
					type="button"
					disabled={disabled}
					// What the reader searched for and didn't find is the name they likely want.
					onClick={() => {
						setName(initialName.slice(0, READER_COLLECTION_NAME_LIMIT));
						edit(true);
					}}
					className="flex h-16 w-full items-center gap-3 rounded-xl px-2 text-start font-medium text-accent outline-none hover:bg-black/[0.04] focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default dark:hover:bg-white/[0.06]"
				>
					{tile}
					{t("newCollection")}
				</button>
			</li>
		);
	}
	const trimmed = name.trim();
	return (
		<li ref={row} className="@container/new-collection">
			<form
				className="new-collection-form flex h-16 items-center gap-3 px-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (!trimmed || saving) return;
					setSaving(true);
					void onCreate(trimmed)
						.then(() => {
							setName("");
							edit(false);
						})
						.catch((error: unknown) => {
							console.error(error);
							toast({ type: "error", title: t("collectionSaveFailed") });
						})
						.finally(() => setSaving(false));
				}}
			>
				{tile}
				<Input
					aria-label={t("collectionNameLabel")}
					placeholder={t("collectionNameLabel")}
					maxLength={READER_COLLECTION_NAME_LIMIT}
					value={name}
					onValueChange={setName}
					onKeyDown={(event) => {
						// Escape leaves the name field, not the whole dialog.
						if (event.key !== "Escape") return;
						event.stopPropagation();
						edit(false);
					}}
					classNames={{ base: "new-collection-name flex-1", inputWrapper: "h-10 min-h-10" }}
				/>
				<Button type="submit" color="accent" isDisabled={!trimmed} isLoading={saving} className="new-collection-create h-10 shrink-0 px-4 font-medium">
					{t("create")}
				</Button>
				<Tooltip content={t("cancel")}>
					<Button isIconOnly variant="transparent" aria-label={t("cancel")} onPress={() => edit(false)} className="h-10 w-10 shrink-0">
						<HugeiconsIcon icon={Cancel01Icon} className="size-5" aria-hidden />
					</Button>
				</Tooltip>
			</form>
		</li>
	);
}

/**
 * One collection: its covers, name and what's in it, then a check the whole
 * row toggles, and a button that opens the collection. A collection shared
 * with the reader shows its owner instead of who it is shared with.
 */
function PickerRow({
	collection,
	entering,
	pending,
	disabled,
	linksInNewTab,
	onToggle,
}: {
	collection: PickerCollection;
	entering: boolean;
	pending: PendingToggle | undefined;
	disabled: boolean;
	linksInNewTab: boolean;
	/** Told whether the collection holds the record as the row shows it. */
	onToggle: (heldRecord: boolean) => void;
}) {
	const t = useTranslations("ui");
	const { ownerId, owner } = collection;
	const checked = shownChecked(collection.holdsRecord, pending);
	return (
		<li className={twMerge("grid grid-rows-[1fr]", entering && "animate-row-open motion-reduce:animate-none")}>
			<div className="flex h-16 min-h-0 items-center gap-1 overflow-hidden">
				<button
					type="button"
					aria-pressed={checked}
					disabled={disabled}
					// A row saving its change ignores presses rather than being disabled, which would drop focus out of the dialog and take Escape with it.
					onClick={pending?.saving ? undefined : () => onToggle(checked)}
					className="group flex h-full min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-start outline-none hover:bg-black/[0.04] focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default dark:hover:bg-white/[0.06]"
				>
					<CoverStack userId={ownerId} collectionId={collection.id} count={collection.count} fanned={false} size="sm" />
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="flex min-w-0 items-center gap-1.5">
							<TruncatedText text={collection.name} className="font-medium text-black/85 dark:text-white/85" />
							{collection.private ? (
								<HugeiconsIcon icon={SquareLock01Icon} className="size-4 shrink-0 opacity-60" aria-label={t("privateCollection")} />
							) : null}
						</span>
						<span className="flex min-w-0 items-center gap-3 text-small text-black/50 dark:text-white/50">
							<span className="flex shrink-0 items-center gap-1 tabular-nums">
								<HugeiconsIcon icon={BookBookmark01Icon} className="size-3.5" aria-hidden />
								{t("collectionRecordCount", { count: collection.count })}
							</span>
							{owner ? (
								<span className="flex min-w-0 items-center gap-1.5">
									<ReaderAvatar reader={owner} size="sm" className="h-5 w-5 shrink-0 text-[9px]" aria-hidden />
									<span className="truncate">{readerDisplayName(owner, t)}</span>
								</span>
							) : (
								<MemberFaces members={collection.members} />
							)}
						</span>
					</span>
					<span
						aria-hidden
						className={twMerge(
							"flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-150",
							checked ? "border-accent bg-accent text-white" : "border-black/20 text-transparent group-hover:border-black/40 dark:border-white/25 dark:group-hover:border-white/45",
						)}
					>
						<HugeiconsIcon icon={Tick02Icon} className="size-3.5" strokeWidth={3} />
					</span>
				</button>
				<Tooltip content={t("openCollection")}>
					<Button
						as={Link}
						href={`/profile/${ownerId}?collectionId=${collection.id}`}
						{...(linksInNewTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}
						isIconOnly
						variant="transparent"
						aria-label={t("openCollection")}
						className="h-10 w-10 shrink-0"
					>
						<HugeiconsIcon icon={ArrowUpRight01Icon} className="size-5" aria-hidden />
					</Button>
				</Tooltip>
			</div>
		</li>
	);
}

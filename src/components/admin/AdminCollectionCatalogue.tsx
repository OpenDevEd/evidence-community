"use client";

import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { ArchiveIcon, ArrowRight01Icon, Cancel01Icon, Delete02Icon, DragDropVerticalIcon, Folder01Icon, FolderAddIcon, FolderInputIcon, FolderOpenIcon, Loading03Icon, SquareLock01Icon, PencilIcon, Undo02Icon, Search01Icon, Settings02Icon } from "@hugeicons/core-free-icons";
import { useDraggable, useDroppable } from "@dnd-kit/react";
import { DropdownItem, DropdownMenu, DropdownTrigger } from "@nextui-org/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
	type KeyboardEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { Dropdown } from "@/components/nextui/Dropdown";
import { Tooltip } from "@/components/nextui/Tooltip";
import { useLibraryConfig } from "@/context/LibraryConfigProvider";
import { NATIVE_SOURCE_CONNECTION_KEY } from "@/lib/admin/constants";

import { useAdminSession } from "./AdminSessionProvider";
import { SourceProviderIcon } from "./SourceProviderIcon";
import { editableCollectionSourceKeys, itemCollectionSourceIsAssignable } from "@/lib/admin/item-collection-policy";
import { useDebouncedValue } from "@/hooks/useDebounce";
import { useFocusedRange } from "@/hooks/useFocusedRange";
import type {
	AdminCollectionCatalogEntry,
	AdminSource,
} from "@/lib/admin/types";

import {
	COLLECTION_DRAG_TYPE,
	type CollectionDragData,
	type CollectionDropDestination,
	RECORD_DRAG_TYPE,
	useAdminDragState,
} from "./AdminDragDropProvider";
import { adminCollectionPath } from "./AdminCollectionPicker";
import {
	adminCollectionBranchKey,
	adminCollectionCatalogueReducer,
	adminCollectionSearchWaiting,
	flattenAdminCollectionCatalogue,
	flattenAdminCollectionSearch,
	type AdminCollectionCatalogueRow,
	type AdminCollectionCatalogueState,
	useAdminCollectionCatalogue,
} from "./useAdminCollectionCatalogue";
import { useAdminLive } from "./admin-live";
import { useResolvedAdminCollections } from "./useResolvedAdminCollections";
import {
	ADMIN_COLLECTION_EXPANSION_EVENT,
	ADMIN_COLLECTION_FOCUS_EVENT,
	ADMIN_COLLECTION_INVALIDATION_EVENT,
	type AdminCollectionFocusRequest,
} from "./admin-collection-events";

const MAX_VISUAL_DEPTH = 8;
const ROW_HEIGHT = 36;

function useResolvedCataloguePath(key: string | null, generation: number) {
	const { entries, retry: retryEntry } = useResolvedAdminCollections(
		key ? [key] : [],
	);
	const entry = entries[0];
	const ancestorKeys = useMemo(
		() => entry?.ancestors.map(({ key: ancestorKey }) => ancestorKey) ?? [],
		[entry],
	);
	const { entries: ancestors, retry: retryAncestors } =
		useResolvedAdminCollections(ancestorKeys);
	useEffect(() => {
		if (generation === 0 || !key) return;
		retryEntry();
		retryAncestors();
	}, [generation, key, retryAncestors, retryEntry]);
	return useMemo(
		() => ({ ancestorKeys, ancestors, entry }),
		[ancestorKeys, ancestors, entry],
	);
}

function RootDropZone({ active }: { active: boolean }) {
	const destination: CollectionDropDestination = {
		position: "root",
		targetCollection: null,
	};
	const { isDropTarget, ref } = useDroppable({
		accept: COLLECTION_DRAG_TYPE,
		data: destination,
		disabled: !active,
		id: "admin-collection-drop:root",
		type: "admin-collection-root",
	});
	if (!active) return null;
	return (
		<div
			ref={ref}
			className={`mx-2 flex h-8 items-center justify-center gap-1.5 rounded-lg border border-dashed text-[11px] ${
				isDropTarget
					? "border-accent bg-accent/[0.12] text-accent-300 dark:bg-accent/20 dark:text-accent-700"
					: "border-black/15 text-black/40 dark:border-white/15 dark:text-white/40"
			}`}
			data-collection-drop="root"
		>
			<HugeiconsIcon icon={FolderInputIcon} aria-hidden size={13} />
			Move to top level
		</div>
	);
}

function EdgeDropZone({
	depth,
	entry,
	position,
}: {
	depth: number;
	entry: AdminCollectionCatalogEntry;
	position: "after" | "before";
}) {
	const destination: CollectionDropDestination = {
		position,
		targetCollection: entry.key,
	};
	const { isDropTarget, ref } = useDroppable({
		accept: COLLECTION_DRAG_TYPE,
		data: { ...destination, targetEntry: entry, targetName: entry.name },
		id: `admin-collection-drop:${position}:${entry.key}`,
		type: `admin-collection-${position}`,
	});
	return (
		<div
			ref={ref}
			aria-hidden
			className={`pointer-events-none absolute inset-x-0 z-20 h-1/4 ${
				position === "before" ? "top-0" : "bottom-0"
			}`}
			data-collection-drop={`${position}:${entry.key}`}
		>
			{isDropTarget ? (
				<span
					className={`absolute h-0.5 rounded-full bg-accent ${
						position === "before" ? "top-0" : "bottom-0"
					}`}
					style={{ left: 8 + depth * 12, right: 4 }}
				/>
			) : null}
		</div>
	);
}

function CollectionActions({
	entry,
	onCreate,
	onDelete,
	onEdit,
	onMove,
}: {
	entry: AdminCollectionCatalogEntry;
	onCreate: (parentCollection: AdminCollectionCatalogEntry | null) => void;
	onDelete: (collection: AdminCollectionCatalogEntry) => void;
	onEdit: (collection: AdminCollectionCatalogEntry) => void;
	onMove: (collection: AdminCollectionCatalogEntry) => void;
}) {
	return (
		<Dropdown placement="bottom-end" shouldCloseOnScroll={false}>
			<DropdownTrigger>
				<button
					aria-label={`Manage ${entry.name}`}
					className="grid size-7 shrink-0 place-items-center rounded-md text-black/40 hover:bg-black/[0.06] hover:text-black/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus dark:text-white/40 dark:hover:bg-white/[0.07] dark:hover:text-white/75"
					type="button"
				>
					<HugeiconsIcon icon={Settings02Icon} aria-hidden size={14} />
				</button>
			</DropdownTrigger>
			<DropdownMenu
				aria-label={`Actions for ${entry.name}`}
				onAction={(key) => {
					if (key === "create") onCreate(entry);
					if (key === "rename") onEdit(entry);
					if (key === "move") onMove(entry);
					if (key === "delete") onDelete(entry);
				}}
			>
				<DropdownItem
					key="create"
					startContent={<HugeiconsIcon icon={FolderAddIcon} aria-hidden size={14} />}
				>
					New inside
				</DropdownItem>
				<DropdownItem
					key="rename"
					startContent={<HugeiconsIcon icon={PencilIcon} aria-hidden size={14} />}
				>
					Rename
				</DropdownItem>
				<DropdownItem
					key="move"
					startContent={<HugeiconsIcon icon={FolderInputIcon} aria-hidden size={14} />}
				>
					Move
				</DropdownItem>
				<DropdownItem
					key="delete"
					color="danger"
					startContent={<HugeiconsIcon icon={Delete02Icon} aria-hidden size={14} />}
				>
					Delete
				</DropdownItem>
			</DropdownMenu>
		</Dropdown>
	);
}

type CollectionRowProps = {
	busy: boolean;
	depth: number;
	editable: boolean;
	entry: AdminCollectionCatalogEntry;
	expanded: boolean;
	focused: boolean;
	hierarchyEnabled: boolean;
	loading: boolean;
	onCreate: (parentCollection: AdminCollectionCatalogEntry | null) => void;
	onDelete: (collection: AdminCollectionCatalogEntry) => void;
	onEdit: (collection: AdminCollectionCatalogEntry) => void;
	onFocus: () => void;
	onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
	onMove: (collection: AdminCollectionCatalogEntry) => void;
	onRestore: (collection: AdminCollectionCatalogEntry) => void;
	onSelect: (key: string) => void;
	onToggle: (entry: AdminCollectionCatalogEntry) => void;
	path?: string;
	positionInSet?: number;
	selected: boolean;
	setSize: number;
	view: "active" | "deleted";
};

function CollectionRow({
	busy,
	depth,
	editable,
	entry,
	expanded,
	focused,
	hierarchyEnabled,
	loading,
	onCreate,
	onDelete,
	onEdit,
	onFocus,
	onKeyDown,
	onMove,
	onRestore,
	onSelect,
	onToggle,
	path,
	positionInSet,
	selected,
	setSize,
	view,
}: CollectionRowProps) {
	const { canPublish } = useAdminSession();
	const canManage = editable && canPublish;
	const movesEnabled =
		canManage && view === "active" && hierarchyEnabled && !busy;
	const visualDepth = Math.min(depth, MAX_VISUAL_DEPTH);
	const {
		activeCollectionKey,
		activeRecordCount,
		activeRecordSourceConnectionKey,
	} = useAdminDragState();
	const invalidCollectionTarget = Boolean(
		activeCollectionKey &&
		(activeCollectionKey === entry.key ||
			entry.ancestors.some(({ key }) => key === activeCollectionKey)),
	);
	const acceptsCollection =
		movesEnabled &&
		Boolean(activeCollectionKey) &&
		!invalidCollectionTarget;
	const acceptsRecords =
		editable &&
		view === "active" &&
		!busy &&
		activeRecordCount > 0 &&
		activeRecordSourceConnectionKey !== null &&
		itemCollectionSourceIsAssignable(
			activeRecordSourceConnectionKey,
			entry.sourceConnectionKey,
		);
	const insideDestination: CollectionDropDestination = {
		position: "inside",
		targetCollection: entry.key,
	};
	const { isDropTarget, ref: insideRef } = useDroppable({
		accept: [COLLECTION_DRAG_TYPE, RECORD_DRAG_TYPE],
		data: {
			...insideDestination,
			targetEntry: entry,
			targetName: entry.name,
		},
		disabled: !acceptsCollection && !acceptsRecords,
		id: `admin-collection-inside:${entry.key}`,
		type: "admin-collection-inside",
	});
	const { handleRef, isDragging, ref } = useDraggable<CollectionDragData>({
		data: {
			collection: entry,
			kind: "collection",
		},
		disabled: !movesEnabled,
		id: `admin-collection:${entry.key}`,
		type: COLLECTION_DRAG_TYPE,
	});
	useEffect(() => {
		if (
			!hierarchyEnabled ||
			!entry.hasChildren ||
			!isDropTarget ||
			expanded
		) {
			return;
		}
		const timeout = window.setTimeout(() => onToggle(entry), 650);
		return () => window.clearTimeout(timeout);
	}, [entry, expanded, hierarchyEnabled, isDropTarget, onToggle]);

	const Icon = selected || expanded ? FolderOpenIcon : Folder01Icon;
	return (
		<div
			ref={hierarchyEnabled ? ref : undefined}
			className={`group relative flex h-full items-center rounded-lg pr-1 text-[13px] ${
				isDragging ? "opacity-35" : ""
			} ${
				selected
					? "font-medium text-black dark:text-white"
					: "text-black/60 dark:text-white/60"
			} ${
				isDropTarget
					? "bg-accent/15 ring-1 ring-inset ring-accent/55 dark:bg-accent/25"
					: selected
						? "bg-accent/[0.12] dark:bg-accent/20"
						: "hover:bg-black/[0.04] dark:hover:bg-white/[0.04]"
			}`}
			data-collection-drop-highlight={isDropTarget ? entry.key : undefined}
			data-collection-key={entry.key}
			style={{ paddingLeft: 4 + visualDepth * 12 }}
		>
			{acceptsCollection ? (
				<>
					<EdgeDropZone
						depth={visualDepth}
						entry={entry}
						position="before"
					/>
					<EdgeDropZone
						depth={visualDepth}
						entry={entry}
						position="after"
					/>
				</>
			) : null}
			{acceptsCollection || acceptsRecords ? (
				<div
					ref={insideRef}
					aria-hidden
					className="pointer-events-none absolute inset-x-0 top-1/4 z-10 h-1/2"
					data-collection-drop={`inside:${entry.key}`}
					data-record-collection-drop={
						acceptsRecords ? entry.key : undefined
					}
				/>
			) : null}
			{entry.hasChildren && hierarchyEnabled ? (
				<button
					aria-label={`${expanded ? "Collapse" : "Expand"} ${entry.name}`}
					className="relative z-30 grid size-6 shrink-0 place-items-center rounded-md text-black/35 hover:bg-black/[0.06] hover:text-black/70 dark:text-white/35 dark:hover:bg-white/[0.07] dark:hover:text-white/70"
					onClick={() => onToggle(entry)}
					type="button"
				>
					<CatalogueChevron expanded={expanded} loading={loading} />
				</button>
			) : movesEnabled ? (
				<button
					ref={handleRef}
					aria-label={`Drag ${entry.name}`}
					className="relative z-30 grid size-6 shrink-0 touch-none place-items-center rounded-md text-black/30 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 dark:text-white/30"
					data-collection-drag-handle={entry.key}
					type="button"
				>
					<HugeiconsIcon icon={DragDropVerticalIcon} aria-hidden size={13} />
				</button>
			) : (
				<span className="size-6 shrink-0" />
			)}
			<button
				aria-disabled={view === "deleted" && !canManage}
				aria-busy={loading || undefined}
				aria-expanded={
					entry.hasChildren && hierarchyEnabled ? expanded : undefined
				}
				aria-level={depth + 1}
				aria-posinset={positionInSet}
				aria-selected={selected}
				aria-setsize={setSize}
				className="relative z-30 flex h-full min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none"
				id={`admin-catalogue-collection:${entry.key}`}
				onClick={() => {
					if (view === "active") onSelect(entry.key);
					else if (canManage) onRestore(entry);
				}}
				onFocus={onFocus}
				onKeyDown={onKeyDown}
				role="treeitem"
				tabIndex={focused ? 0 : -1}
				type="button"
			>
				<HugeiconsIcon
					icon={Icon}
					aria-hidden
					className={`shrink-0 ${
						selected
							? "text-accent-300 dark:text-accent-700"
							: "opacity-55"
					}`}
					size={14}
				/>
				<span className="min-w-0 flex-1 truncate">
					<span className="block truncate">{entry.name}</span>
					{path ? (
						<span className="block truncate text-[10px] font-normal opacity-50">
							{path}
						</span>
					) : null}
				</span>
				{!canManage ? (
					<HugeiconsIcon icon={SquareLock01Icon} aria-label="Collection editing unavailable" className="shrink-0 opacity-35" size={11} />
				) : null}
			</button>
			{view === "deleted" && canManage ? (
				<Tooltip content={`Restore ${entry.name}`}>
					<button
						aria-label={`Restore ${entry.name}`}
						className="relative z-30 grid size-7 shrink-0 place-items-center rounded-md text-black/40 hover:bg-black/[0.06] dark:text-white/40 dark:hover:bg-white/[0.07]"
						onClick={() => onRestore(entry)}
						type="button"
					>
						<HugeiconsIcon icon={Undo02Icon} aria-hidden size={13} />
					</button>
				</Tooltip>
			) : view === "active" && canManage ? (
				<div className="relative z-30 flex items-center opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
					{entry.hasChildren && hierarchyEnabled ? (
						<button
							ref={handleRef}
							aria-label={`Drag ${entry.name}`}
							className="grid size-7 shrink-0 touch-none place-items-center rounded-md text-black/35 hover:bg-black/[0.06] hover:text-black/75 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus dark:text-white/35 dark:hover:bg-white/[0.07] dark:hover:text-white/75"
							data-collection-drag-handle={entry.key}
							type="button"
						>
							<HugeiconsIcon icon={DragDropVerticalIcon} aria-hidden size={14} />
						</button>
					) : null}
					<CollectionActions
						entry={entry}
						onCreate={onCreate}
						onDelete={onDelete}
						onEdit={onEdit}
						onMove={onMove}
					/>
				</div>
			) : null}
		</div>
	);
}

type CatalogueProps = {
	busy: boolean;
	onCreate: (parentCollection: AdminCollectionCatalogEntry | null) => void;
	onDelete: (collection: AdminCollectionCatalogEntry) => void;
	onEdit: (collection: AdminCollectionCatalogEntry) => void;
	onMove: (collection: AdminCollectionCatalogEntry) => void;
	onRestore: (collection: AdminCollectionCatalogEntry) => void;
	onSelect: (key: string) => void;
	scrollElement: HTMLElement | null;
	selectedCollection: string | null;
	sources: AdminSource[];
};

type CatalogueStatusRow = Exclude<
	AdminCollectionCatalogueRow,
	{ kind: "collection" } | { kind: "source" }
>;

/** Whether a branch is still waiting for its first page. */
function branchLoading(
	state: AdminCollectionCatalogueState,
	sourceConnectionKey: string,
	parentCollection: string | null,
) {
	const branch = state.branches.get(
		adminCollectionBranchKey(sourceConnectionKey, parentCollection),
	);
	return !branch || branch.status === "idle" || branch.status === "loading";
}

/** An expanded row spins its chevron until its first page of children lands. */
function rowLoading(
	row: AdminCollectionCatalogueRow,
	state: AdminCollectionCatalogueState,
	expandedSources: ReadonlySet<string>,
	expandedCollections: ReadonlySet<string>,
	searchMode: boolean,
) {
	if (row.kind === "source") {
		return (
			expandedSources.has(row.source.key) &&
			branchLoading(state, row.source.key, null)
		);
	}
	return (
		row.kind === "collection" &&
		collectionLoading(row.entry, state, expandedCollections, searchMode)
	);
}

function collectionLoading(
	entry: AdminCollectionCatalogEntry,
	state: AdminCollectionCatalogueState,
	expandedCollections: ReadonlySet<string>,
	searchMode: boolean,
) {
	return (
		!searchMode &&
		entry.hasChildren &&
		expandedCollections.has(entry.key) &&
		branchLoading(state, entry.sourceConnectionKey, entry.key)
	);
}

/** Show a linked collection as soon as it resolves. Earlier branches can still insert rows above it. */
function selectionTarget(
	rows: readonly AdminCollectionCatalogueRow[],
	key: string,
	loading: (row: AdminCollectionCatalogueRow) => boolean,
) {
	const index = rows.findIndex(
		(row) => row.kind === "collection" && row.entry.key === key,
	);
	if (index < 0) return null;
	for (let i = 0; i < index; i++) {
		if (loading(rows[i]!)) return { index, settled: false };
	}
	return { index, settled: true };
}

function CatalogueChevron({
	expanded,
	loading,
}: {
	expanded: boolean;
	loading: boolean;
}) {
	return loading ? (
		<HugeiconsIcon icon={Loading03Icon} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" size={13} />
	) : (
		<HugeiconsIcon icon={ArrowRight01Icon} aria-hidden className={`shrink-0 ${expanded ? "rotate-90" : ""}`} size={13} />
	);
}

/**
 * Whether a source row offers a chevron. The library snapshot says how many
 * collections a source holds, so collapsed sources stay unfetched; once a
 * branch has loaded, its real contents win.
 */
function sourceHasCollections(
	state: AdminCollectionCatalogueState,
	source: AdminSource,
) {
	const branch = state.branches.get(adminCollectionBranchKey(source.key, null));
	if (branch && branch.status === "ready") {
		return branch.items.length + branch.revealed.length > 0;
	}
	return source.collectionCount > 0;
}

type ShownCatalogue = {
	rows: AdminCollectionCatalogueRow[];
	searchMode: boolean;
	view: "active" | "deleted";
};

/**
 * The list on screen. While a search's first page loads, the list it replaces (the tree or the last results) stays
 * in place, dimmed and inert, until the new rows arrive.
 */
function useShownCatalogue(next: ShownCatalogue, waiting: boolean) {
	const [shown, setShown] = useState(next);
	if (!waiting && shown !== next) setShown(next);
	return { ...(waiting ? shown : next), stale: waiting };
}

export function AdminCollectionCatalogue({
	busy,
	onCreate,
	onDelete,
	onEdit,
	onMove,
	onRestore,
	onSelect,
	scrollElement,
	selectedCollection,
	sources,
}: CatalogueProps) {
	"use no memo";
	const { identity } = useLibraryConfig();
	const {
		invalidate: catalogueInvalidate,
		loadChildren,
		loadSearch,
		refresh: catalogueRefresh,
		reveal,
		state: catalogueState,
	} = useAdminCollectionCatalogue();
	// A collection someone else adds, renames, moves or removes shows where it belongs without a reload.
	useAdminLive(["collections"], catalogueRefresh, 2_000);
	const { activeCollectionKey } = useAdminDragState();
	const [query, setQuery] = useState("");
	const debouncedQuery = useDebouncedValue(query.trim(), 250);
	const [view, setView] = useState<"active" | "deleted">("active");
	const editableSourceKeys = useMemo(() => editableCollectionSourceKeys(sources), [sources]);	const [expandedSources, setExpandedSources] = useState(
		() => new Set([NATIVE_SOURCE_CONNECTION_KEY]),
	);
	const [expandedCollections, setExpandedCollections] = useState<Set<string>>(
		new Set(),
	);
	const [focusedId, setFocusedId] = useState<string>(
		`source:${NATIVE_SOURCE_CONNECTION_KEY}`,
	);
	const [pendingFocusKey, setPendingFocusKey] = useState<string | null>(null);
	const [pendingFocusEntry, setPendingFocusEntry] =
		useState<AdminCollectionCatalogEntry | null>(null);
	const catalogueListRef = useRef<HTMLDivElement>(null);
	const [scrollMargin, setScrollMargin] = useState(0);
	const pendingStatusFocus = useRef<{
		branchKey: string;
		intent: "first" | "status";
		parentCollection: string | null;
		sourceConnectionKey: string;
		waiting: boolean;
	} | null>(null);
	const restoredExpansion = useRef(false);
	const scrolledSelection = useRef("");
	const storageKey = `admin.collection-catalogue.expanded:${identity.baseUrl}`;
	// The virtualizer needs where the tree starts in the sidebar it scrolls with. It is measured before the first paint
	// the sidebar is there for, and a ResizeObserver measures it again whenever a section above the tree, or the tree,
	// changes size: they load and open after the tree mounts.
	useLayoutEffect(() => {
		const list = catalogueListRef.current;
		if (!list || !scrollElement) return;
		const measure = () =>
			setScrollMargin(
				list.getBoundingClientRect().top -
					scrollElement.getBoundingClientRect().top +
					scrollElement.scrollTop,
			);
		const observer = new ResizeObserver(measure);
		for (const section of scrollElement.children) observer.observe(section);
		observer.observe(list);
		measure();
		return () => observer.disconnect();
	}, [scrollElement]);
	useEffect(() => {
		const cancelStaleStatusTransfer = (event: FocusEvent) => {
			const pending = pendingStatusFocus.current;
			if (!pending?.waiting) return;
			const target = event.target;
			if (
				target instanceof HTMLElement &&
				target.dataset.catalogueStatusBranch === pending.branchKey
			) {
				return;
			}
			pendingStatusFocus.current = null;
		};
		document.addEventListener("focusin", cancelStaleStatusTransfer);
		return () =>
			document.removeEventListener("focusin", cancelStaleStatusTransfer);
	}, []);
	useEffect(() => {
		try {
			const saved = window.localStorage.getItem(storageKey);
			if (saved) {
				const parsed = JSON.parse(saved) as {
					collections?: string[];
					sources?: string[];
				};
				setExpandedSources(
					new Set([
						NATIVE_SOURCE_CONNECTION_KEY,
						...(parsed.sources ?? []),
					]),
				);
				setExpandedCollections(new Set(parsed.collections ?? []));
			}
		} catch {
			// Expansion persistence is optional; catalogue navigation remains usable.
		}
		restoredExpansion.current = true;
	}, [storageKey]);

	useEffect(() => {
		if (!restoredExpansion.current) return;
		try {
			window.localStorage.setItem(
				storageKey,
				JSON.stringify({
					collections: [...expandedCollections],
					sources: [...expandedSources],
				}),
			);
		} catch {
			// Expansion persistence is optional; catalogue navigation remains usable.
		}
	}, [expandedCollections, expandedSources, storageKey]);

	useEffect(() => {
		const expand = (event: Event) => {
			const keys = (event as CustomEvent<string[]>).detail;
			if (!Array.isArray(keys)) return;
			setExpandedCollections((current) => new Set([...current, ...keys]));
		};
		window.addEventListener(ADMIN_COLLECTION_EXPANSION_EVENT, expand);
		return () =>
			window.removeEventListener(
				ADMIN_COLLECTION_EXPANSION_EVENT,
				expand,
			);
	}, []);

	useEffect(() => {
		const handleInvalidation = () => {
			scrolledSelection.current = "";
			setPendingFocusEntry(null);
			catalogueInvalidate();
		};
		window.addEventListener(
			ADMIN_COLLECTION_INVALIDATION_EVENT,
			handleInvalidation,
		);
		return () =>
			window.removeEventListener(
				ADMIN_COLLECTION_INVALIDATION_EVENT,
				handleInvalidation,
			);
	}, [catalogueInvalidate]);

	useEffect(() => {
		const handleFocus = (event: Event) => {
			const request = (event as CustomEvent<AdminCollectionFocusRequest>)
				.detail;
			if (!request || typeof request.key !== "string") return;
			setPendingFocusEntry(request.entry ?? null);
			setPendingFocusKey(request.key);
		};
		window.addEventListener(ADMIN_COLLECTION_FOCUS_EVENT, handleFocus);
		return () =>
			window.removeEventListener(
				ADMIN_COLLECTION_FOCUS_EVENT,
				handleFocus,
			);
	}, []);

	useEffect(() => {
		if (!pendingFocusEntry) return;
		reveal([pendingFocusEntry]);
		setExpandedSources(
			(current) =>
				new Set([...current, pendingFocusEntry.sourceConnectionKey]),
		);
		setExpandedCollections(
			(current) =>
				new Set([
					...current,
					...pendingFocusEntry.ancestors.map(({ key }) => key),
				]),
		);
	}, [pendingFocusEntry, reveal]);

	const selectedKey =
		selectedCollection && selectedCollection !== "all"
			? selectedCollection
			: null;
	const selectedPath = useResolvedCataloguePath(
		selectedKey,
		catalogueState.generation,
	);
	useEffect(() => {
		if (!selectedPath.entry) return;
		reveal([...selectedPath.ancestors, selectedPath.entry]);
		setExpandedSources(
			(current) =>
				new Set([...current, selectedPath.entry!.sourceConnectionKey]),
		);
		setExpandedCollections(
			(current) => new Set([...current, ...selectedPath.ancestorKeys]),
		);
	}, [reveal, selectedPath]);
	const pendingFocusPath = useResolvedCataloguePath(
		pendingFocusEntry ? null : pendingFocusKey,
		catalogueState.generation,
	);
	useEffect(() => {
		if (!pendingFocusPath.entry) return;
		reveal([...pendingFocusPath.ancestors, pendingFocusPath.entry]);
		setExpandedSources(
			(current) =>
				new Set([
					...current,
					pendingFocusPath.entry!.sourceConnectionKey,
				]),
		);
		setExpandedCollections(
			(current) =>
				new Set([...current, ...pendingFocusPath.ancestorKeys]),
		);
	}, [pendingFocusPath, reveal]);

	const searchRequested = view === "deleted" || debouncedQuery.length > 0;
	const searchInput = useMemo(
		() => ({
			query: debouncedQuery,
			sourceConnectionKey: null,
			state: view === "deleted" ? ("deleted" as const) : ("active" as const),
		}),
		[debouncedQuery, view],
	);
	useEffect(() => {
		if (!searchRequested) return;
		void loadSearch(searchInput);
	}, [catalogueState.generation, loadSearch, searchInput, searchRequested]);

	useEffect(() => {
		if (searchRequested) return;
		const expandedRootBranches = [...expandedSources].map((sourceKey) => ({
			branch: catalogueState.branches.get(
				adminCollectionBranchKey(sourceKey, null),
			),
			sourceKey,
		}));
		const capacity = Math.max(
			0,
			4 -
				expandedRootBranches.filter(
					({ branch }) => branch?.status === "loading",
				).length,
		);
		for (const { sourceKey } of expandedRootBranches
			.filter(({ branch }) => !branch || branch.status === "idle")
			.slice(0, capacity)) {
			void loadChildren(sourceKey, null);
		}
	}, [catalogueState.branches, expandedSources, loadChildren, searchRequested]);

	const catalogueTreeState = useMemo(
		() =>
			pendingFocusEntry
				? adminCollectionCatalogueReducer(catalogueState, {
						entries: [pendingFocusEntry],
						type: "reveal",
					})
				: catalogueState,
		[catalogueState, pendingFocusEntry],
	);
	const treeRows = useMemo(
		() =>
			flattenAdminCollectionCatalogue(
				catalogueTreeState,
				sources,
				expandedSources,
				expandedCollections,
			),
		[catalogueTreeState, expandedCollections, expandedSources, sources],
	);
	useEffect(() => {
		if (searchRequested) return;
		const expandedChildBranches = treeRows.flatMap((row) => {
			if (
				row.kind !== "collection" ||
				!row.entry.hasChildren ||
				!expandedCollections.has(row.entry.key)
			) {
				return [];
			}
			return [
				{
					branch: catalogueState.branches.get(
						adminCollectionBranchKey(
							row.entry.sourceConnectionKey,
							row.entry.key,
						),
					),
					entry: row.entry,
				},
			];
		});
		const capacity = Math.max(
			0,
			4 -
				expandedChildBranches.filter(
					({ branch }) => branch?.status === "loading",
				).length,
		);
		const missing = expandedChildBranches
			.filter(({ branch }) => !branch || branch.status === "idle")
			.slice(0, capacity)
			.map(({ entry }) => entry);
		for (const entry of missing) {
			void loadChildren(entry.sourceConnectionKey, entry.key);
		}
	}, [
		catalogueState.branches,
		expandedCollections,
		loadChildren,
		searchRequested,
		treeRows,
	]);

	const searchRows = useMemo(
		() => flattenAdminCollectionSearch(catalogueState.search),
		[catalogueState.search],
	);
	const nextCatalogue = useMemo(
		() => ({
			rows: searchRequested ? searchRows : treeRows,
			searchMode: searchRequested,
			view,
		}),
		[searchRequested, searchRows, treeRows, view],
	);
	const {
		rows,
		searchMode,
		stale,
		// The view the rows on screen were read for, which can trail the toggle while the next list loads.
		view: listView,
	} = useShownCatalogue(
		nextCatalogue,
		searchRequested &&
			adminCollectionSearchWaiting(catalogueState.search, searchInput),
	);
	const rowId = useCallback((row: AdminCollectionCatalogueRow) => {
		if (row.kind === "source") return `source:${row.source.key}`;
		if (row.kind === "collection") return `collection:${row.entry.key}`;
		return `status:${row.branchKey}`;
	}, []);
	const registerRowFocus = (id: string) => {
		if (selectedKey) scrolledSelection.current = selectedKey;
		setFocusedId(id);
	};
	const focusableRows = useMemo(
		() =>
			rows.filter(
				(row) =>
					row.kind === "source" ||
					row.kind === "collection" ||
					row.kind === "loading" ||
					row.kind === "loadMore" ||
					row.kind === "error",
			),
		[rows],
	);
	const pendingTreeFocus = useRef<string | null>(null);
	useEffect(() => {
		const id = pendingTreeFocus.current;
		if (!id) return;
		const target = document.getElementById(`admin-catalogue-${id}`);
		if (!target) return;
		target.focus({ preventScroll: true });
		pendingTreeFocus.current = null;
	});
	useEffect(() => {
		if (
			focusableRows.length > 0 &&
			!focusableRows.some((row) => rowId(row) === focusedId)
		) {
			setFocusedId(rowId(focusableRows[0]!));
		}
	}, [focusableRows, focusedId, rowId]);
	const focusedIndex = rows.findIndex((row) => rowId(row) === focusedId);
	const pendingFocusIndex =
		pendingFocusKey === null
			? -1
			: rows.findIndex(
					(row) =>
						row.kind === "collection" &&
						row.entry.key === pendingFocusKey &&
						(!pendingFocusEntry ||
							(row.entry.parentCollection === pendingFocusEntry.parentCollection &&
								row.entry.revision === pendingFocusEntry.revision)),
				);
	const rangeExtractor = useFocusedRange(focusedIndex, pendingFocusIndex);
	const getItemKey = useCallback(
		(index: number) => rowId(rows[index]!),
		[rows, rowId],
	);
	// eslint-disable-next-line react-hooks/incompatible-library
	const virtualizer = useVirtualizer({
		count: rows.length,
		estimateSize: () => ROW_HEIGHT,
		getItemKey,
		getScrollElement: () => scrollElement,
		// Before the sidebar is measured, and on the server, the rows a sidebar this tall would show are drawn, so the
		// tree is there with the page.
		initialRect: { width: 0, height: 900 },
		overscan: 8,
		scrollMargin,
		rangeExtractor,
	});
	const isLoading = useCallback(
		(row: AdminCollectionCatalogueRow) =>
			rowLoading(
				row,
				catalogueTreeState,
				expandedSources,
				expandedCollections,
				searchMode,
			),
		[catalogueTreeState, expandedCollections, expandedSources, searchMode],
	);
	useLayoutEffect(() => {
		if (!selectedKey || searchMode || !scrollElement) return;
		if (scrolledSelection.current === selectedKey) return;
		const target = selectionTarget(rows, selectedKey, isLoading);
		if (!target) return;
		virtualizer.scrollToIndex(target.index, { align: "center" });
		if (target.settled) {
			scrolledSelection.current = selectedKey;
			return;
		}
		// The reader can scroll away before the branch above finishes loading.
		const { scrollTop } = scrollElement;
		const onScroll = () => {
			if (scrollElement.scrollTop !== scrollTop) scrolledSelection.current = selectedKey;
		};
		scrollElement.addEventListener("scroll", onScroll);
		return () => scrollElement.removeEventListener("scroll", onScroll);
	}, [isLoading, rows, scrollElement, searchMode, selectedKey, virtualizer]);
	const focusRow = (target: AdminCollectionCatalogueRow | undefined) => {
		if (!target) return;
		const id = rowId(target);
		const rowIndex = rows.indexOf(target);
		if (rowIndex >= 0)
			virtualizer.scrollToIndex(rowIndex, { align: "auto" });
		pendingTreeFocus.current = id;
		registerRowFocus(id);
		const mountedTarget = document.getElementById(`admin-catalogue-${id}`);
		if (mountedTarget) {
			mountedTarget.focus({ preventScroll: true });
			pendingTreeFocus.current = null;
		}
	};
	const focusRelative = (currentId: string, offset: number) => {
		const index = focusableRows.findIndex(
			(row) => rowId(row) === currentId,
		);
		focusRow(
			focusableRows[
				Math.max(0, Math.min(focusableRows.length - 1, index + offset))
			],
		);
	};
	const focusBoundary = (position: "end" | "start") =>
		focusRow(
			position === "start" ? focusableRows[0] : focusableRows.at(-1),
		);
	const navigateTree = (event: KeyboardEvent<HTMLElement>, id: string) => {
		const moves: Record<string, (() => void) | undefined> = {
			ArrowDown: () => focusRelative(id, 1),
			ArrowUp: () => focusRelative(id, -1),
			End: () => focusBoundary("end"),
			Home: () => focusBoundary("start"),
		};
		const move = moves[event.key];
		if (!move) return;
		event.preventDefault();
		move();
	};
	const branchOwner = (
		sourceConnectionKey: string,
		parentCollection: string | null,
	) =>
		parentCollection
			? focusableRows.find(
					(row) =>
						row.kind === "collection" &&
						row.entry.key === parentCollection,
				)
			: focusableRows.find(
					(row) =>
						row.kind === "source" &&
						row.source.key === sourceConnectionKey,
				);
	const focusParent = (entry: AdminCollectionCatalogEntry) =>
		focusRow(branchOwner(entry.sourceConnectionKey, entry.parentCollection));
	const focusFirstChild = (
		sourceConnectionKey: string,
		parentCollection: string | null,
	) => {
		const child = focusableRows.find(
			(row) =>
				row.kind === "collection" &&
				row.entry.sourceConnectionKey === sourceConnectionKey &&
				row.entry.parentCollection === parentCollection,
		);
		if (child) {
			focusRow(child);
			return;
		}
		// Still loading: move to the first child once it lands.
		if (branchLoading(catalogueState, sourceConnectionKey, parentCollection)) {
			pendingStatusFocus.current = {
				branchKey: adminCollectionBranchKey(
					sourceConnectionKey,
					parentCollection,
				),
				intent: "first",
				parentCollection,
				sourceConnectionKey,
				waiting: true,
			};
		}
	};
	const pendingFocusBranch = pendingFocusEntry
		? catalogueState.branches.get(
				adminCollectionBranchKey(
					pendingFocusEntry.sourceConnectionKey,
					pendingFocusEntry.parentCollection,
				),
			)
		: null;
	const pendingFocusCanSettle =
		!pendingFocusEntry ||
		(pendingFocusBranch?.status === "ready" &&
			!pendingFocusBranch.loadingMore);
	useEffect(() => {
		// Rows kept from the list before are inert: focus waits for the new ones.
		if (!pendingFocusKey || busy || stale) return;
		if (pendingFocusIndex < 0) {
			if (
				searchMode &&
				(catalogueState.search.status === "ready" ||
					catalogueState.search.status === "error") &&
				!catalogueState.search.loadingMore
			) {
				document
					.querySelector<HTMLElement>(
						'[aria-label="Search collections"]',
					)
					?.focus({ preventScroll: true });
				setPendingFocusKey(null);
				setPendingFocusEntry(null);
			}
			return;
		}
		virtualizer.scrollToIndex(pendingFocusIndex, { align: "center" });
		let secondFrame = 0;
		const firstFrame = window.requestAnimationFrame(() => {
			secondFrame = window.requestAnimationFrame(() => {
				const target =
					document.querySelector<HTMLElement>(
						`[data-collection-drag-handle="${pendingFocusKey}"]`,
					) ??
					document.getElementById(
						`admin-catalogue-collection:${pendingFocusKey}`,
					);
				if (!target) return;
				target.focus({ preventScroll: true });
				if (pendingFocusCanSettle) {
					setPendingFocusKey(null);
					setPendingFocusEntry(null);
				}
			});
		});
		return () => {
			window.cancelAnimationFrame(firstFrame);
			window.cancelAnimationFrame(secondFrame);
		};
	}, [
		busy,
		catalogueState.search.loadingMore,
		catalogueState.search.status,
		pendingFocusIndex,
		pendingFocusCanSettle,
		pendingFocusKey,
		rows,
		searchMode,
		stale,
		virtualizer,
	]);

	const toggleSource = (key: string) => {
		setExpandedSources((current) => {
			const next = new Set(current);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};
	const toggleCollection = useCallback(
		(entry: AdminCollectionCatalogEntry) => {
			setExpandedCollections((current) => {
				const next = new Set(current);
				if (next.has(entry.key)) next.delete(entry.key);
				else next.add(entry.key);
				return next;
			});
			if (!expandedCollections.has(entry.key))
				void loadChildren(entry.sourceConnectionKey, entry.key);
		},
		[expandedCollections, loadChildren],
	);

	const loadMore = (row: CatalogueStatusRow) => {
		const retryingMore = row.kind === "error" && row.retryMode === "more";
		const more = row.kind === "loadMore" || retryingMore;
		const requestOptions = more
			? { force: retryingMore, more: true }
			: { force: true };
		// A refreshing branch has no status row to hold focus, so its owner
		// holds it until the first page lands.
		if (!more && !searchMode)
			focusRow(branchOwner(row.sourceConnectionKey, row.parentCollection));
		pendingStatusFocus.current = {
			branchKey: row.branchKey,
			intent: more ? "status" : "first",
			parentCollection: row.parentCollection,
			sourceConnectionKey: row.sourceConnectionKey,
			waiting: true,
		};
		if (searchMode) {
			void loadSearch(searchInput, requestOptions);
			return;
		}
		void loadChildren(
			row.sourceConnectionKey,
			row.parentCollection,
			requestOptions,
		);
	};
	useEffect(() => {
		const pending = pendingStatusFocus.current;
		if (!pending?.waiting) return;
		const status = rows.find(
			(row) =>
				row.kind !== "collection" &&
				row.kind !== "source" &&
				row.kind !== "empty" &&
				row.branchKey === pending.branchKey,
		);
		if (
			stale ||
			status?.kind === "loading" ||
			(pending.branchKey !== "search" &&
				branchLoading(
					catalogueState,
					pending.sourceConnectionKey,
					pending.parentCollection,
				))
		)
			return;
		pendingStatusFocus.current = null;
		if (status?.kind === "error") {
			focusRow(status);
			return;
		}
		if (pending.intent === "status" && status) {
			focusRow(status);
			return;
		}
		const loaded = rows.filter(
			(
				row,
			): row is Extract<
				AdminCollectionCatalogueRow,
				{ kind: "collection" }
			> =>
				row.kind === "collection" &&
				(pending.branchKey === "search" ||
					(row.entry.sourceConnectionKey ===
						pending.sourceConnectionKey &&
						row.entry.parentCollection ===
							pending.parentCollection)),
		);
		const loadedTarget =
			pending.intent === "first" ? loaded[0] : loaded.at(-1);
		if (loadedTarget) {
			focusRow(loadedTarget);
			return;
		}
		const owner = branchOwner(
			pending.sourceConnectionKey,
			pending.parentCollection,
		);
		if (owner) {
			focusRow(owner);
			return;
		}
		document
			.querySelector<HTMLElement>('[aria-label="Search collections"]')
			?.focus({ preventScroll: true });
	}, [branchOwner, catalogueState, focusRow, focusableRows, rows, stale]);

	return (
		<section
			className="flex min-h-0 flex-1 flex-col"
			aria-label="Collection catalogue"
		>
			<div className="flex shrink-0 items-center gap-1.5 px-2 pb-2 pt-1">
				<label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-black/[0.045] px-2.5 text-black/45 focus-within:ring-2 focus-within:ring-focus/40 dark:bg-white/[0.055] dark:text-white/45">
					<HugeiconsIcon icon={Search01Icon} aria-hidden className="shrink-0" size={13} />
					<input
						aria-label="Search collections"
						className="min-w-0 flex-1 bg-transparent text-xs text-black outline-none placeholder:text-black/35 dark:text-white dark:placeholder:text-white/35"
						onChange={(event) => setQuery(event.target.value)}
						placeholder={
							view === "deleted"
								? "Search deleted"
								: "Search collections"
						}
						value={query}
					/>
					{query ? (
						<button
							aria-label="Clear collection search"
							className="grid size-5 place-items-center rounded text-black/35 hover:text-black/70 dark:text-white/35 dark:hover:text-white/70"
							onClick={() => setQuery("")}
							type="button"
						>
							<HugeiconsIcon icon={Cancel01Icon} aria-hidden size={12} />
						</button>
					) : null}
				</label>
				<Tooltip
					content={
						view === "deleted"
							? "Show active collections"
							: "Show deleted collections"
					}
				>
					<button
						aria-label={
							view === "deleted"
								? "Show active collections"
								: "Show deleted collections"
						}
						aria-pressed={view === "deleted"}
						className={`grid size-8 shrink-0 place-items-center rounded-lg ${view === "deleted" ? "bg-accent/[0.12] text-accent-300 dark:bg-accent/20 dark:text-accent-700" : "text-black/40 hover:bg-black/[0.05] dark:text-white/40 dark:hover:bg-white/[0.06]"}`}
						onClick={() =>
							setView((current) =>
								current === "active" ? "deleted" : "active",
							)
						}
						type="button"
					>
						<HugeiconsIcon icon={ArchiveIcon} aria-hidden size={14} />
					</button>
				</Tooltip>
			</div>
			<div
				ref={catalogueListRef}
				className="min-h-0 flex-1 px-2"
				role="tree"
				aria-busy={stale}
				aria-label={
					listView === "deleted" ? "Deleted collections" : "Collections"
				}
			>
				<div
					className={`relative w-full transition-opacity duration-200 motion-reduce:transition-none ${stale ? "opacity-50 delay-300" : ""}`}
					inert={stale || undefined}
					style={{ height: virtualizer.getTotalSize() }}
				>
					{virtualizer.getVirtualItems().map((virtualRow) => {
						const row = rows[virtualRow.index]!;
						const id = rowId(row);
						const loading = isLoading(row);
						return (
							<div
								key={virtualRow.key}
								ref={virtualizer.measureElement}
								className="absolute left-0 top-0 w-full py-px"
								data-index={virtualRow.index}
								style={{
									height: ROW_HEIGHT,
									transform: `translateY(${virtualRow.start - scrollMargin}px)`,
								}}
							>
								{row.kind === "source" ? (
									<button
										aria-busy={loading || undefined}
										aria-expanded={expandedSources.has(
											row.source.key,
										)}
										aria-level={1}
										aria-posinset={row.positionInSet}
										aria-selected={false}
										aria-setsize={row.setSize}
										className="flex h-full w-full items-center gap-2 rounded-lg px-2 text-left text-catalogue-label font-medium text-black/50 hover:bg-black/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus dark:text-white/50 dark:hover:bg-white/[0.04]"
										id={`admin-catalogue-${id}`}
										onClick={() =>
											toggleSource(row.source.key)
										}
										onFocus={() => registerRowFocus(id)}
										onKeyDown={(event) => {
											navigateTree(event, id);
											if (event.key === "ArrowRight") {
												event.preventDefault();
												if (
													expandedSources.has(
														row.source.key,
													)
												)
													focusFirstChild(
														row.source.key,
														null,
													);
												else
													toggleSource(
														row.source.key,
													);
											}
											if (
												event.key === "ArrowLeft" &&
												expandedSources.has(
													row.source.key,
												)
											) {
												event.preventDefault();
												toggleSource(row.source.key);
											}
										}}
										role="treeitem"
										tabIndex={focusedId === id ? 0 : -1}
										type="button"
									>
										{sourceHasCollections(
											catalogueTreeState,
											row.source,
										) ? (
											<CatalogueChevron
												expanded={expandedSources.has(
													row.source.key,
												)}
												loading={loading}
											/>
										) : (
											<span aria-hidden className="size-catalogue-icon shrink-0" />
										)}
										<span className="grid size-catalogue-icon shrink-0 place-items-center">
											{row.source.key !==
												NATIVE_SOURCE_CONNECTION_KEY &&
											row.source.readOnly ? (
												<HugeiconsIcon icon={SquareLock01Icon} aria-hidden size={13} />
											) : (
												<SourceProviderIcon
													provider={row.source.provider}
													size={13}
												/>
											)}
										</span>
										<span className="min-w-0 truncate">
											{row.source.label}
										</span>
									</button>
								) : row.kind === "collection" ? (
									<CollectionRow
										busy={busy}
										depth={searchMode ? 0 : row.depth}
										editable={editableSourceKeys.has(
											row.entry.sourceConnectionKey,
										)}
										entry={row.entry}
										expanded={expandedCollections.has(
											row.entry.key,
										)}
										focused={focusedId === id}
										hierarchyEnabled={!searchMode}
										loading={loading}
										onCreate={onCreate}
										onDelete={onDelete}
										onEdit={onEdit}
										onFocus={() => registerRowFocus(id)}
										onKeyDown={(event) => {
											navigateTree(event, id);
											if (
												!searchMode &&
												event.key === "ArrowRight" &&
												row.entry.hasChildren
											) {
												event.preventDefault();
												if (
													expandedCollections.has(
														row.entry.key,
													)
												)
													focusFirstChild(
														row.entry.sourceConnectionKey,
														row.entry.key,
													);
												else
													toggleCollection(row.entry);
											}
											if (
												!searchMode &&
												event.key === "ArrowLeft"
											) {
												event.preventDefault();
												if (
													expandedCollections.has(
														row.entry.key,
													)
												)
													toggleCollection(row.entry);
												else focusParent(row.entry);
											}
										}}
										onMove={onMove}
										onRestore={onRestore}
										onSelect={onSelect}
										onToggle={toggleCollection}
										path={
											searchMode
												? adminCollectionPath(
														row.entry,
														sources,
													)
												: undefined
										}
										positionInSet={row.positionInSet}
										selected={
											selectedCollection === row.entry.key
										}
										setSize={row.setSize}
										view={listView}
									/>
								) : row.kind === "empty" ? (
									row.branchKey === "search" ? (
										<div className="flex h-full items-center px-3 text-[11px] text-black/35 dark:text-white/35">
											{listView === "deleted"
												? "No deleted collections"
												: "No matching collections"}
										</div>
									) : null
								) : (
									<button
										aria-busy={row.kind === "loading" || undefined}
										aria-disabled={row.kind === "loading"}
										className={`flex h-full w-full items-center gap-2 rounded-lg px-3 text-left text-[11px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus ${row.kind === "loading" ? "cursor-wait text-black/35 dark:text-white/35" : "text-accent-300 hover:bg-accent/[0.08] dark:text-accent-700"}`}
										aria-level={row.depth + 1}
										aria-posinset={row.positionInSet}
										aria-selected={false}
										aria-setsize={row.setSize}
										data-catalogue-status-branch={
											row.branchKey
										}
										id={`admin-catalogue-${id}`}
										onClick={() => {
											if (row.kind !== "loading")
												loadMore(row);
										}}
										onFocus={() => {
											registerRowFocus(id);
											pendingStatusFocus.current = {
												branchKey: row.branchKey,
												intent:
													row.kind === "loadMore"
														? "status"
														: "first",
												parentCollection:
													row.parentCollection,
												sourceConnectionKey:
													row.sourceConnectionKey,
												waiting: row.kind === "loading",
											};
										}}
										onKeyDown={(event) => {
											navigateTree(event, id);
										}}
										role="treeitem"
										tabIndex={focusedId === id ? 0 : -1}
										type="button"
									>
										{row.kind === "loading" ? (
											<>
												<HugeiconsIcon icon={Loading03Icon} aria-hidden className="animate-spin" size={13} />
												Load more
											</>
										) : row.kind === "error" ? (
											"Try again"
										) : (
											"Load more"
										)}
									</button>
								)}
							</div>
						);
					})}
				</div>
			</div>
			<RootDropZone
				active={!searchMode && Boolean(activeCollectionKey)}
			/>
		</section>
	);
}

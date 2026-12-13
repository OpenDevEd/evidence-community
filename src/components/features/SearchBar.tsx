"use client";

import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { twMerge } from "@/lib/tw-merge";
import { PropsOf } from "@nextui-org/react";
import { Input } from "@/components/nextui/Input";
import { useDebounce } from "@/hooks/useDebounce";
import { useEarlyTyping } from "@/hooks/useEarlyTyping";
import { followsInThisTab } from "@/lib/follows-in-this-tab";
import { useInlineChatLayout } from "@/context/InlineChatLayout";

/** A focus request older than this belongs to an earlier page visit. */
const FOCUS_REQUEST_MAX_AGE_MS = 1000;

type Draft = { sourceSearch: string; value: string };

/**
 * The field's search: take what was typed (it runs once typing stops), cancel, and run now. A search still waiting when the field goes away
 * (a result followed straight after typing) never runs, since it would write the next page's address. It stops being
 * what was typed, and a page kept for Back shows the search it has again, not the words that never ran.
 */
/** Whether a click follows a link in this tab to another page. */
function leavesPage(event: MouseEvent) {
	const link = (event.target as Element | null)?.closest?.("a[href]");
	if (!link || !followsInThisTab(event) || link.getAttribute("target") === "_blank") return false;
	return !link.getAttribute("href")?.startsWith("#");
}

/** Whether a click is on a control that clears the search itself. */
const dropsTypedSearch = (event: MouseEvent) => Boolean((event.target as Element | null)?.closest?.("[data-drops-typed-search]"));

function useWaitingSearch(
	handleSearchChange: (search: string) => void,
	setDraft: (update: (draft: Draft) => Draft) => void,
	onTyped?: (text: string | null) => void,
	onSearchAgain?: () => void,
) {
	const [run, pause, cancel, now] = useDebounce((text: string) => {
		onTyped?.(null);
		handleSearchChange(text);
	}, 300);
	// The timer is the outside system: this drops what it still holds.
	useEffect(
		() => () => {
			cancel();
			onTyped?.(null);
			setDraft((draft) => ({ ...draft, value: draft.sourceSearch }));
		},
		[cancel, onTyped, setDraft],
	);
	// The document's clicks: a link followed in this tab straight after typing leaves the page, and the waiting search
	// must not write this page's address under that navigation. A control that clears the search itself (the map's close
	// button, marked `data-drops-typed-search`) drops it too, and the field shows the search as it is. Listened to in
	// capture, before the link navigates or the control acts.
	useEffect(() => {
		const leave = (event: MouseEvent) => {
			const clears = dropsTypedSearch(event);
			if (!clears && !leavesPage(event)) return;
			cancel();
			onTyped?.(null);
			if (clears) setDraft((draft) => ({ ...draft, value: draft.sourceSearch }));
		};
		document.addEventListener("click", leave, true);
		return () => document.removeEventListener("click", leave, true);
	}, [cancel, onTyped, setDraft]);
	const take = (text: string) => {
		setDraft((draft) => ({ ...draft, value: text }));
		onTyped?.(text);
		run(text);
	};
	// Run now: what was typed, or with nothing waiting, the search shown again.
	const searchNow = () => {
		if (!now()) onSearchAgain?.();
	};
	return { takeTyped: take, pauseSearch: pause, cancelSearch: cancel, searchNow };
}

/** Enter searches, and with Ctrl or Cmd asks the assistant instead. */
function onEnter(event: KeyboardEvent, search: () => void, ask: () => void) {
	if (event.key !== "Enter") return;
	if (!(event.metaKey || event.ctrlKey)) {
		// Searched at once on Enter only. Searching when the box loses focus moved the results under the button
		// being pressed, and that click was lost. Open in OpenScholar reads what was typed itself (onTyped).
		search();
		return;
	}
	event.preventDefault();
	ask();
}

/** Takes focus when the chat beside the results asks for it, if `enabled`. */
function useFocusOnRequest(field: RefObject<HTMLElement | null>, enabled?: boolean) {
	const { searchFocusRequest } = useInlineChatLayout();

	useEffect(() => {
		// This also runs when the field comes back after the split view
		// closes, which is what it is for. An old request must not steal
		// focus on a later visit.
		if (
			!enabled ||
			Date.now() - searchFocusRequest > FOCUS_REQUEST_MAX_AGE_MS
		) {
			return;
		}
		const element = field.current?.querySelector("input");
		if (!element) return;
		element.focus({ preventScroll: true });
		element.setSelectionRange(element.value.length, element.value.length);
	}, [enabled, field, searchFocusRequest]);
}

/** What the field shows: what was typed, until the search it was typed over changes to another one. */
function useDraft(search: string) {
	const [draft, setDraft] = useState<Draft>({ sourceSearch: search, value: search });
	const value = draft.sourceSearch === search || draft.value === search ? draft.value : search;
	if (draft.sourceSearch !== search) setDraft({ sourceSearch: search, value });
	return [value, setDraft] as const;
}

export function SearchBar({
	handleSearchChange,
	onSearchAgain,
	onTyped,
	search,
	classNames,
	endContent,
	focusOnRequest,
	onAsk,
	trailing,
}: {
	handleSearchChange: (search: string) => void;
	/** Enter on the search already shown runs it again, so what was published since it ran shows. */
	onSearchAgain?: () => void;
	/** What the field holds while its search waits to run, and null once it has run or been cleared. */
	onTyped?: (text: string | null) => void;
	search: string;
	classNames?: PropsOf<typeof Input>["classNames"];
	/** A fixed node drawn inside the field, such as an icon. */
	endContent?: ReactNode;
	/**
	 * Drawn over the end of the field, outside it. Anything the field draws
	 * inside itself keeps the text as it was when the field was first drawn,
	 * so a control that acts on what the reader typed belongs here.
	 */
	trailing?: (ask: () => void) => ReactNode;
	/**
	 * Take focus when the chat beside the results asks for it. Only the main
	 * library field should: the copy inside the chat is gone by then.
	 */
	focusOnRequest?: boolean;
	/**
	 * Takes the text away from the field: the reader is asking with it, not
	 * searching for it. Both Ctrl or Cmd with Enter and any button in
	 * `endContent` come through here, so they always send what the field
	 * holds at that moment rather than what it held when it was drawn.
	 */
	onAsk?: (text: string, clear: () => void) => void;
}) {
	// The extended field does not hand back the input itself, so it is found
	// through the wrapper around it.
	const baseRef = useRef<HTMLDivElement>(null);
	useFocusOnRequest(baseRef, focusOnRequest);
	const [localValue, setDraft] = useDraft(search);
	const { takeTyped, pauseSearch, cancelSearch, searchNow } = useWaitingSearch(
		handleSearchChange,
		setDraft,
		onTyped,
		onSearchAgain,
	);
	const t = useTranslations("ui");

	const clear = useCallback(() => {
		// Drop the search that was still waiting to run: letting it through
		// would change the page address a second time, moments later.
		cancelSearch();
		onTyped?.(null);
		setDraft({ sourceSearch: search, value: "" });
		handleSearchChange("");
	}, [cancelSearch, handleSearchChange, onTyped, search, setDraft]);

	const ask = () => {
		if (!onAsk) return;
		// A slow window mustn't run a search. If chat is busy, Enter can still use the text.
		pauseSearch();
		const input = baseRef.current?.querySelector("input");
		onAsk(localValue, () => {
			// The reader may already have moved on to another search.
			if (input?.isConnected && input.value === localValue) clear();
		});
	};
	useEarlyTyping(baseRef, localValue, takeTyped);

	const field = (
		<Input
			baseRef={baseRef}
			autoCorrect="off"
			onKeyDown={(event) => onEnter(event, searchNow, ask)}
			value={localValue}
			onChange={(e) => takeTyped(e.target.value)}
			onClear={clear}
			placeholder={t("search")}
			size={"lg"}
			classNames={{
				...classNames,
				inputWrapper: twMerge(
					"h-10 lg:h-12 min-h-10 lg:min-h-12",
					classNames?.inputWrapper,
				),
				base: twMerge("col-span-2", classNames?.base),
				// A control drawn over the field's end (Ask AI) keeps the clear button and the text clear of it.
				...(trailing ? { clearButton: twMerge("end-36", classNames?.clearButton), input: twMerge("pe-32", classNames?.input) } : {}),
			}}
			isClearable
			clearButtonLabel={t("clearSearch")}
			startContent={
				<HugeiconsIcon icon={Search01Icon}
					aria-label={t("searchIconAriaLabel")}
					className="size-6 text-black/60 dark:text-white/40"
				/>
			}
			endContent={endContent}
		/>
	);

	return <WithTrailing field={field} trailing={trailing} ask={ask} />;
}

/**
 * The field with a control drawn over its end, and the same parent with or without one. The library page adds its Ask
 * AI button only once it knows the reader's keyboard, after the page is interactive, and a new parent would draw the
 * field again, taking the focus from someone already typing. Without a control the parent draws no box of its own.
 */
function WithTrailing({ field, trailing, ask }: {
	field: ReactNode;
	trailing?: (ask: () => void) => ReactNode;
	ask: () => void;
}) {
	const control = trailing?.(ask);
	return (
		<div className={control ? "relative flex min-w-0 flex-1 items-center" : "contents"}>
			{field}
			{control && <div className="absolute inset-y-0 right-3 flex items-center">{control}</div>}
		</div>
	);
}

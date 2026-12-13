"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { Drawer, DrawerContent } from "@nextui-org/react";
import { AnimatePresence, useReducedMotion } from "framer-motion";
import { useState } from "react";

import { HugeiconsIcon } from "@/components/icons/Hugeicon";
import { Button } from "@/components/nextui/Button";
import { DialogLayer } from "@/components/nextui/Popover";

import { useAdminSession } from "./AdminSessionProvider";
import { publishView } from "./ImportDone";
import { ImportDoneStep } from "./ImportDoneStep";
import { ImportReviewStep, ReviewTabs } from "./ImportReviewStep";
import { ImportSteps } from "./ImportSteps";
import { InputNote, LeavingSpan, sheetTransition, StageFade } from "./import-parts";
import { DropHint, ImportAdd, SheetDrop, SourceTabs, UploadButton } from "./ImportAdd";
import { action, stillWorking } from "./admin-import";
import { useImportFlow, type ImportFlowProps, type ImportFlowState } from "./import-flow";

/**
 * Import records from PDFs, a pasted DOI list or bibliography files, in a
 * sheet that slides in over the record table, which stays in view. PDFs are
 * read by AI, which fills their metadata, judges their OpenAlex topics and
 * answers the library's checks, following the library's guidance. Every
 * source ends in the same review, and the chosen records become unpublished
 * drafts in one call.
 */
export function AdminImportDialog({ isOpen, ...props }: ImportFlowProps & { isOpen: boolean }) {
	// Each opening starts fresh; closing keeps the contents while the sheet slides out.
	const [opening, setOpening] = useState(0);
	const [wasOpen, setWasOpen] = useState(isOpen);
	if (isOpen !== wasOpen) {
		setWasOpen(isOpen);
		if (isOpen) setOpening((value) => value + 1);
	}
	return <ImportHost isOpen={isOpen} key={opening} {...props} />;
}

function ImportHost({ isOpen, ...props }: ImportFlowProps & { isOpen: boolean }) {
	const flow = useImportFlow(props);
	return (
		<Drawer
			classNames={{ base: "max-w-[36rem] border-s border-black/10 bg-background_light dark:border-white/10 dark:bg-background" }}
			hideCloseButton
			isOpen={isOpen}
			onOpenChange={(open) => {
				if (!open) flow.onClose();
			}}
			placement="right"
			size="2xl"
		>
			<DialogLayer>
				<DrawerContent>{isOpen ? <ImportSheet flow={flow} /> : null}</DrawerContent>
			</DialogLayer>
		</Drawer>
	);
}

/**
 * The sheet: the header on the sheet's background, then one lighter panel
 * for every step. On the Add step the source tabs sit on top of the panel,
 * the chosen one joined to it, as in the record inspector.
 */
function ImportSheet({ flow }: { flow: ImportFlowState }) {
	const { canPublish } = useAdminSession();
	const view = flow.stage === "done" && flow.batch ? publishView(flow.batch, flow.choosePublish, canPublish) : null;
	return (
		<SheetDrop flow={flow}>
			<SheetHeader flow={flow} />
			<StageTabs flow={flow} />
			<div className={`flex min-h-0 flex-1 flex-col bg-card_light dark:bg-card ${flow.stage === "done" ? "border-t border-black/[0.06] dark:border-white/[0.06]" : ""}`}>
				<StageFade stage={flow.stage}>
					<StageBody flow={flow} view={view} />
				</StageFade>
				{/* On a phone the actions wrap under the collections rather than clip them. */}
				<footer className="flex min-h-16 shrink-0 flex-wrap items-center gap-2 border-t border-black/[0.06] px-5 py-3 dark:border-white/[0.06]">
					<FooterNote canPublish={canPublish} flow={flow} />
					<span className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
						<StageActions canPublish={canPublish} flow={flow} view={view} />
					</span>
				</footer>
			</div>
		</SheetDrop>
	);
}

type PublishView = ReturnType<typeof publishView>;

function SheetHeader({ flow }: { flow: ImportFlowState }) {
	return (
		<header className="flex h-14 shrink-0 items-center gap-3 px-5">
			<h2 className="whitespace-nowrap text-base font-semibold text-black/90 dark:text-white/90">Import records</h2>
			<span className="flex-1" />
			{/* The steps make way for Close on a phone. */}
			<span className="hidden sm:block">
				<ImportSteps stage={flow.stage} />
			</span>
			<Button aria-label="Close" className="-me-1.5 size-8 !min-w-8 shrink-0" isIconOnly onPress={flow.onClose} size="xs" variant="transparent">
				<HugeiconsIcon aria-hidden icon={Cancel01Icon} size={16} />
			</Button>
		</header>
	);
}

// The review shows once there is an import to review.
const reviewing = (flow: ImportFlowState) => flow.stage === "review" && Boolean(flow.batch);

function StageTabs({ flow }: { flow: ImportFlowState }) {
	if (flow.stage === "input") return <SourceTabs flow={flow} />;
	return reviewing(flow) ? <ReviewTabs flow={flow} /> : null;
}

function StageBody({ flow, view }: { flow: ImportFlowState; view: PublishView | null }) {
	if (flow.stage === "input") return <ImportAdd flow={flow} />;
	if (view) return <ImportDoneStep flow={flow} />;
	return reviewing(flow) ? <ImportReviewStep flow={flow} /> : null;
}

const hasProblem = (flow: ImportFlowState) => Boolean(flow.error || flow.footerProblem);

/** A problem with the input, what happens next in the review, or how to add files. */
function FooterNote({ canPublish, flow }: { canPublish: boolean; flow: ImportFlowState }) {
	if (hasProblem(flow)) return <InputNote flow={flow} />;
	if (flow.stage === "review") return <p className="min-w-0 flex-1 basis-full text-xs leading-5 text-black/50 sm:basis-0 dark:text-white/50">{reviewNote(flow, canPublish)}</p>;
	return flow.stage === "done" ? null : <DropHint flow={flow} />;
}

// What importing will do with the chosen records, said by the note and the button.
const sendingOn = (flow: ImportFlowState) => flow.batch?.kind === "pdfs" && flow.batch.outcome === "send";

/** The chosen records that can go on as they are: the rest lack something publishing needs, named on their rows. */
const sendableCount = (flow: ImportFlowState) => flow.rows.filter((row) => flow.selected.has(row.id) && !Object.keys(flow.needsOf(row)).length).length;

function reviewNote(flow: ImportFlowState, canPublish: boolean) {
	if (flow.reading) return "Reading carries on if you close this";
	return sendingOn(flow) ? sendNote(flow, canPublish) : "The chosen records become drafts";
}

/** What sending on does with the chosen records: those lacking something publishing needs stay drafts. */
function sendNote(flow: ImportFlowState, canPublish: boolean) {
	const held = flow.selected.size - sendableCount(flow);
	if (held) return `${held} ${held === 1 ? "stays a draft" : "stay drafts"} to complete in the editor`;
	return canPublish ? "Each goes on as its PDF attaches" : "Sent to an editor for review as their PDFs attach";
}

/** The import's main button: importing alone, or importing and sending on, published or to the review queue. */
function importLabel(flow: ImportFlowState, publish: boolean) {
	const sendable = sendableCount(flow);
	if (!sendingOn(flow) || !sendable) return action("Import", flow.selected.size, "record", "records");
	return sendLabel(flow.selected.size, sendable, publish ? "publish" : "queue");
}

/** Whether importing sends drafts on, so an Editor or Owner chooses between publishing and the review queue. */
const choosesPublish = (flow: ImportFlowState, canPublish: boolean) => canPublish && sendingOn(flow) && sendableCount(flow) > 0;

const sendLabel = (chosen: number, sendable: number, verb: "publish" | "queue") => {
	const what = verb === "publish" ? (count: number) => `publish ${count}` : (count: number) => `send ${count} to the queue`;
	return sendable === chosen ? `Import and ${what(sendable)}` : `Import ${chosen} and ${what(sendable)}`;
};

function StageActions({ canPublish, flow, view }: { canPublish: boolean; flow: ImportFlowState; view: PublishView | null }) {
	if (flow.stage === "input") return <InputActions flow={flow} />;
	if (view) return <DoneActions canPublish={canPublish} flow={flow} view={view} />;
	return flow.stage === "review" ? <ReviewActions canPublish={canPublish} flow={flow} /> : null;
}

function InputActions({ flow }: { flow: ImportFlowState }) {
	return (
		<>
			<UploadButton flow={flow} />
			<Button className="min-w-28" color="accent" isDisabled={flow.problem !== null} isLoading={flow.busy} onPress={flow.start} size="sm" variant="solid">
				{flow.primaryLabel}
			</Button>
		</>
	);
}

// A PDF import waits on the server, so leaving its review goes back beside it and discarding ends it.
const pdfImport = (flow: ImportFlowState) => flow.batch?.kind === "pdfs";

function ReviewActions({ canPublish, flow }: { canPublish: boolean; flow: ImportFlowState }) {
	return (
		<>
			{pdfImport(flow) ? (
				<Button isDisabled={flow.locked} onPress={flow.addBeside} size="sm" variant="transparent">
					Back
				</Button>
			) : null}
			<Button isDisabled={flow.locked} onPress={flow.restart} size="sm" variant="transparent">
				{pdfImport(flow) ? "Discard" : "Back"}
			</Button>
			<ImportButtons canPublish={canPublish} flow={flow} />
		</>
	);
}

/** Import, or for an Editor or Owner sending drafts on, import and publish beside import and send to the queue. */
function ImportButtons({ canPublish, flow }: { canPublish: boolean; flow: ImportFlowState }) {
	const choosing = choosesPublish(flow, canPublish);
	return (
		<>
			{choosing ? (
				<Button isDisabled={flow.reading || flow.locked} onPress={() => flow.commit(false)} size="sm" variant="muted">
					{importLabel(flow, false)}
				</Button>
			) : null}
			<Button className="min-w-32" color="accent" isDisabled={flow.reading || flow.selected.size === 0} isLoading={flow.locked} onPress={() => flow.commit(choosing)} size="sm" variant="solid">
				{importLabel(flow, choosing)}
			</Button>
		</>
	);
}

/** Sends the chosen drafts on: published, or for an Editor or Owner, to the review queue instead. */
function SendButtons({ canPublish, flow, view }: { canPublish: boolean; flow: ImportFlowState; view: PublishView }) {
	return (
		<span className="flex gap-2">
			{canPublish && !view.started ? (
				<Button isDisabled={!view.chosen.size} onPress={() => flow.send(view.toSend(), false)} size="sm" variant="muted">
					{view.queueLabel}
				</Button>
			) : null}
			<Button className="min-w-32" color="accent" isDisabled={view.started || !view.chosen.size} onPress={() => flow.send(view.toSend(), canPublish)} size="sm" variant="solid">
				{view.label}
			</Button>
		</span>
	);
}

function DoneActions({ canPublish, flow, view }: { canPublish: boolean; flow: ImportFlowState; view: PublishView }) {
	const busy = stillWorking(flow.batch!);
	const reduceMotion = useReducedMotion();
	return (
		<>
			<Button isDisabled={busy} onPress={flow.restart} size="sm" variant="transparent">
				Import more
			</Button>
			{/* While the server sends the drafts on itself, there is nothing to send here. It shows while some draft can go, so
			   it folds in as one can and away once none is left, and the buttons beside it slide instead of jumping. */}
			<AnimatePresence initial={false}>
				{view.publishable.length && !view.serverSending ? (
					// Folded, its start margin takes back the footer's gap, so it leaves no space. It clips only while it moves, so
					// the button's focus ring shows. Folding, it takes no click, which would send with the choices it last had.
					<LeavingSpan animate={{ marginInlineStart: "0px", opacity: 1, transitionEnd: { overflow: "visible" }, width: "auto" }} className="flex" exit={{ marginInlineStart: "-8px", opacity: 0, overflow: "hidden", width: 0 }} initial={{ marginInlineStart: "-8px", opacity: 0, overflow: "hidden", width: 0 }} key="send" transition={sheetTransition(reduceMotion, 0.22)}>
						<SendButtons canPublish={canPublish} flow={flow} view={view} />
					</LeavingSpan>
				) : null}
			</AnimatePresence>
			<Button className="min-w-20" isDisabled={busy} onPress={flow.finish} size="sm" variant="muted">
				Done
			</Button>
		</>
	);
}

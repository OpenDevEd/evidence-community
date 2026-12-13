"use client";

import type { ComponentProps } from "react";
import useSWRImmutable from "swr/immutable";
import { twMerge } from "@/lib/tw-merge";
import type { AIMarkdown as Renderer } from "../markdown/Markdown";

const load = () => import("../markdown/Markdown").then(m => m.AIMarkdown);

export function prepareChatText() {
	void load().catch(() => {});
}

export function AIMarkdown(props: ComponentProps<typeof Renderer>) {
	// Plain questions stay in the same paragraph when the formatter arrives.
	// Leave links, multiple lines and any possible markup to the full renderer.
	const plain = typeof props.children === "string" && /^\p{L}[\p{L}\p{M}\p{N} ,?!'’،؟-]*\.?$/u.test(props.children);
	const { data: Markdown } = useSWRImmutable(plain ? null : "chat-markdown", load);
	if (!plain && Markdown) return <Markdown {...props} />;
	return (
		<div className={twMerge("ai-markdown", props.className)}>
			<p className={plain ? "my-0" : "my-0 whitespace-pre-wrap"}>{props.children}</p>
		</div>
	);
}

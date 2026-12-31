import { Check, ChevronDown, CornerDownLeft, MessageCircleQuestion, Send, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { Fragment, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { RichFence } from "@/components/rich/rich-fence";
import { t } from "@/i18n";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Tip } from "@/ui/tooltip";
import { CountdownBar, CountdownPill, useRemaining } from "./countdown.tsx";
import {
	type ChoiceField,
	type DeckCard,
	type FormBlock,
	type FormDraft,
	type FormModel,
	type FormSection,
	type Span,
	type TextField,
	choiceDraft,
	initialFormDraft,
	parseForm,
	pickChoice,
	toFormData,
	toggleChoiceOther,
} from "./form-model.ts";
import type { OmpStore, PendingRequest } from "./omp-store.ts";

// ───────────────────────────── content ─────────────────────────────

const SPAN_CLASS: Record<NonNullable<Span["style"]>, string> = {
	code: "rounded bg-surface-3 px-1 py-px font-mono text-[0.92em]",
	strong: "font-semibold",
	em: "italic",
	mark: "rounded bg-warning/20 px-0.5",
};

function Spans({ spans }: { spans: readonly Span[] }) {
	return (
		<>
			{spans.map((s, i) =>
				s.text === "\n" ? (
					<br key={i} />
				) : s.style ? (
					<span key={i} className={SPAN_CLASS[s.style]}>
						{s.text}
					</span>
				) : (
					<Fragment key={i}>{s.text}</Fragment>
				),
			)}
		</>
	);
}

/** Only images that cannot reach anything on this machine: web addresses and inline data. */
const SAFE_IMAGE = /^(https?:|data:image\/)/i;

function ContentBlock({ block }: { block: Exclude<FormBlock, { kind: "field" }> }) {
	switch (block.kind) {
		case "text":
			return block.heading ? (
				<h4 className="text-[13.5px] font-semibold leading-snug">
					<Spans spans={block.spans} />
				</h4>
			) : (
				<p className="break-words text-[13.5px] leading-relaxed">
					<Spans spans={block.spans} />
				</p>
			);
		case "list": {
			const List = block.ordered ? "ol" : "ul";
			return (
				<List className={cn("flex flex-col gap-1 pl-5 text-[13px] leading-relaxed", block.ordered ? "list-decimal" : "list-disc")}>
					{block.items.map((item, i) => (
						<li key={i} className="break-words">
							<Spans spans={item} />
						</li>
					))}
				</List>
			);
		}
		case "pre":
			return <pre className="scrollbar-thin overflow-x-auto rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs leading-relaxed">{block.text}</pre>;
		case "mermaid":
			return <RichFence kind="mermaid" code={block.source} />;
		case "table":
			return (
				<div className="scrollbar-thin overflow-x-auto rounded-lg shadow-[inset_0_0_0_1px_var(--border)]">
					<table className="w-full border-collapse text-xs">
						<tbody>
							{block.rows.map((row, r) => (
								<tr key={r} className={cn(r < block.headerRows ? "bg-surface-2 font-semibold" : "border-t")}>
									{row.map((cell, c) => (
										<td key={c} className="px-2.5 py-1.5 align-top">
											<Spans spans={cell} />
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			);
		case "image":
			return SAFE_IMAGE.test(block.src) ? (
				<img src={block.src} alt={block.alt} loading="lazy" referrerPolicy="no-referrer" className="max-h-80 max-w-full rounded-lg bg-surface-2 object-contain" />
			) : block.alt ? (
				<p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted-foreground">{t("Image: {alt}", { alt: block.alt })}</p>
			) : null;
	}
}

// ───────────────────────────── controls ─────────────────────────────

function OptionRow({ multi, selected, disabled, onPick, children }: { multi: boolean; selected: boolean; disabled?: boolean; onPick: () => void; children: ReactNode }) {
	return (
		<button
			type="button"
			role={multi ? "checkbox" : "radio"}
			aria-checked={selected}
			disabled={disabled}
			onClick={onPick}
			className={cn(
				"group/opt flex min-h-11 w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-[background-color,box-shadow,transform] duration-150 ease-out active:scale-[0.99] focus-visible:shadow-[0_0_0_2px_var(--accent)] disabled:pointer-events-none disabled:opacity-45 coarse:min-h-13",
				selected ? "bg-accent-soft shadow-[inset_0_0_0_1.5px_var(--accent)]" : "bg-surface-2 shadow-[inset_0_0_0_1px_var(--border)] hover:bg-surface-3 hover:shadow-[inset_0_0_0_1px_var(--border-strong)]",
			)}
		>
			<span
				aria-hidden
				className={cn(
					"mt-0.5 grid size-5 shrink-0 place-items-center border transition-colors duration-150",
					multi ? "rounded-md" : "rounded-full",
					selected ? "border-accent bg-accent text-accent-foreground" : "border-border-strong bg-background text-transparent group-hover/opt:border-subtle",
				)}
			>
				{selected ? <Check className="animate-pop-in size-3" strokeWidth={3} /> : null}
			</span>
			<span className="min-w-0 flex-1 break-words text-[13.5px] font-medium leading-snug">{children}</span>
		</button>
	);
}

const INPUT_CLASS =
	"w-full rounded-xl bg-surface-2 px-3 py-2 text-[13.5px] outline-none shadow-[inset_0_0_0_1px_var(--border)] transition-shadow placeholder:text-subtle focus:shadow-[inset_0_0_0_1.5px_var(--accent)] coarse:min-h-11";

function ChoiceControl({ field, draft, onChange }: { field: ChoiceField; draft: FormDraft; onChange: (name: string, value: FormDraft[string]) => void }) {
	const current = choiceDraft(draft, field.name);
	const id = useId();
	if (field.select && !field.multi) {
		return (
			<label className="flex flex-col gap-1.5">
				{field.label.length > 0 ? (
					<span className="text-[13px] font-medium">
						<Spans spans={field.label} />
					</span>
				) : null}
				<select className={INPUT_CLASS} value={current.picked[0] ?? ""} onChange={(e) => onChange(field.name, pickChoice(field, current, e.target.value))}>
					{field.options.map((o) => (
						<option key={o.value} value={o.value} disabled={o.disabled}>
							{o.label.map((s) => s.text).join("")}
						</option>
					))}
				</select>
			</label>
		);
	}
	return (
		<div role={field.multi ? "group" : "radiogroup"} aria-labelledby={field.label.length > 0 ? id : undefined} aria-label={field.label.length > 0 ? undefined : field.question} className="flex flex-col gap-1.5">
			{field.label.length > 0 && field.select ? (
				<span id={id} className="text-[13px] font-medium">
					<Spans spans={field.label} />
				</span>
			) : null}
			{field.options.map((o) => (
				<OptionRow key={o.value} multi={field.multi} selected={current.picked.includes(o.value)} disabled={o.disabled} onPick={() => onChange(field.name, pickChoice(field, current, o.value))}>
					<Spans spans={o.label} />
				</OptionRow>
			))}
			{field.other ? (
				<>
					<OptionRow multi={field.multi} selected={current.otherOn} onPick={() => onChange(field.name, toggleChoiceOther(field, current))}>
						{t("Other…")}
					</OptionRow>
					{current.otherOn ? (
						<input
							// biome-ignore lint/a11y/noAutofocus: the person just chose to type their own answer
							autoFocus
							className={cn(INPUT_CLASS, "animate-fade-in")}
							placeholder={t("Type your answer")}
							aria-label={t("Your own answer")}
							value={current.otherText}
							onChange={(e) => onChange(field.name, { ...current, otherText: e.target.value })}
						/>
					) : null}
				</>
			) : null}
		</div>
	);
}

function TextControl({ field, draft, onChange }: { field: TextField; draft: FormDraft; onChange: (name: string, value: FormDraft[string]) => void }) {
	const value = typeof draft[field.name] === "string" ? (draft[field.name] as string) : "";
	const missing = field.required && value.trim() === "";
	return (
		<label className="flex flex-col gap-1.5">
			{field.label.length > 0 ? (
				<span className="text-[13px] font-medium">
					<Spans spans={field.label} />
					{field.required ? <span className="ml-0.5 text-danger">*</span> : null}
				</span>
			) : null}
			{field.type === "textarea" ? (
				<textarea className={cn(INPUT_CLASS, "resize-y leading-relaxed")} rows={field.rows} placeholder={field.placeholder} value={value} aria-invalid={missing || undefined} onChange={(e) => onChange(field.name, e.target.value)} />
			) : (
				<input
					className={INPUT_CLASS}
					type={field.type}
					placeholder={field.placeholder}
					min={field.min}
					max={field.max}
					step={field.step}
					value={value}
					aria-invalid={missing || undefined}
					onChange={(e) => onChange(field.name, e.target.value)}
				/>
			)}
		</label>
	);
}

function SectionView({ section, draft, onChange }: { section: FormSection; draft: FormDraft; onChange: (name: string, value: FormDraft[string]) => void }) {
	const body = section.blocks.map((block, i) =>
		block.kind === "field" ? (
			block.field.kind === "choice" ? (
				<ChoiceControl key={`f${block.field.name}`} field={block.field} draft={draft} onChange={onChange} />
			) : (
				<TextControl key={`f${block.field.name}`} field={block.field} draft={draft} onChange={onChange} />
			)
		) : (
			<ContentBlock key={i} block={block} />
		),
	);
	if (!section.fieldset) return <div className="flex flex-col gap-2.5">{body}</div>;
	return (
		<fieldset className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-surface-1 p-3 shadow-[inset_0_0_0_1px_var(--border)]">
			{section.title.length > 0 ? (
				<legend className="float-left mb-0.5 w-full text-[13.5px] font-semibold leading-snug">
					<Spans spans={section.title} />
				</legend>
			) : null}
			{body}
		</fieldset>
	);
}

function DeckCardView({ card, value, yes, no, onChange }: { card: DeckCard; value: boolean | null; yes: string; no: string; onChange: (value: boolean | null) => void }) {
	return (
		<div className={cn("flex flex-col gap-2.5 rounded-xl p-3 transition-[background-color,box-shadow] duration-150", value === true ? "bg-success/8 shadow-[inset_0_0_0_1.5px_var(--success)]" : value === false ? "bg-danger/6 shadow-[inset_0_0_0_1.5px_var(--danger)]" : "bg-surface-2 shadow-[inset_0_0_0_1px_var(--border)]")}>
			{card.blocks.map((block, i) => (block.kind === "field" ? null : <ContentBlock key={i} block={block} />))}
			<div className="flex gap-2">
				<Button variant={value === false ? "danger" : "secondary"} className="flex-1" aria-pressed={value === false} onClick={() => onChange(value === false ? null : false)}>
					<ThumbsDown /> {no || t("No")}
				</Button>
				<Button variant={value === true ? "primary" : "secondary"} className="flex-1" aria-pressed={value === true} onClick={() => onChange(value === true ? null : true)}>
					<ThumbsUp /> {yes || t("Yes")}
				</Button>
			</div>
		</div>
	);
}

// ───────────────────────────── the card ─────────────────────────────

/** How many controls have an answer (a skipped card, an empty field and an unpicked choice do not count). */
function answeredCount(model: FormModel, draft: FormDraft): number {
	let n = 0;
	for (const f of model.fields) {
		const v = draft[f.name];
		if (f.kind === "text") {
			n += typeof v === "string" && v.trim() !== "" ? 1 : 0;
			continue;
		}
		const choice = choiceDraft(draft, f.name);
		n += choice.picked.length > 0 || (choice.otherOn && choice.otherText.trim() !== "") ? 1 : 0;
	}
	for (const c of model.deck?.cards ?? []) n += typeof draft[c.name] === "boolean" ? 1 : 0;
	return n;
}

/**
 * OMP 19's `ask`: the agent's HTML form, rendered from its parsed model and answered in one go. Every control is sent with its
 * current value (OMP fills nothing in); ⌘/Ctrl+Enter sends.
 */
export function FormCard({ store, request, onCollapse, className }: { store: OmpStore; request: PendingRequest; onCollapse?: () => void; className?: string }) {
	const model = useMemo(() => parseForm(request.html ?? ""), [request.html]);
	const [draft, setDraft] = useState<FormDraft>(() => initialFormDraft(model));
	const [sending, setSending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const remaining = useRemaining(request);
	const cardRef = useRef<HTMLElement>(null);
	const total = model.fields.length + (model.deck?.cards.length ?? 0);
	const answered = answeredCount(model, draft);

	const onChange = useCallback((name: string, value: FormDraft[string]) => setDraft((prev) => ({ ...prev, [name]: value })), []);

	const submit = useCallback(async () => {
		setSending(true);
		setError(null);
		try {
			await store.answerForm(request.requestId, toFormData(model, draft));
		} catch (e) {
			setError(errorText(e));
			setSending(false);
		}
	}, [store, request.requestId, model, draft]);

	const decline = useCallback(async () => {
		setSending(true);
		setError(null);
		try {
			await store.respond(request.requestId, null);
		} catch (e) {
			setError(errorText(e));
			setSending(false);
		}
	}, [store, request.requestId]);

	useEffect(() => {
		const el = cardRef.current;
		if (!el) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || sending) return;
			e.preventDefault();
			void submit();
		};
		el.addEventListener("keydown", onKey);
		return () => el.removeEventListener("keydown", onKey);
	}, [submit, sending]);

	return (
		<section ref={cardRef} tabIndex={-1} aria-label={t("Question from the agent")} className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl bg-overlay shadow-pop outline-none", className)}>
			{remaining !== null && request.timeoutMs !== undefined ? <CountdownBar remaining={remaining} total={request.timeoutMs} /> : null}
			<div className="flex shrink-0 items-center gap-2 px-3.5 pt-3 pb-1.5">
				<span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
					<MessageCircleQuestion className="size-3.5" />
				</span>
				<span className="min-w-0 truncate rounded-md bg-surface-3 px-2 py-0.5 text-2xs font-medium text-muted-foreground">{total > 1 ? t("{count} questions", { count: total }) : t("Question")}</span>
				<span className="flex-1" />
				{remaining !== null ? <CountdownPill remaining={remaining} /> : null}
				<Tip label={t("Cancel — this stops the agent's current turn")}>
					<Button variant="ghost" size="icon-sm" aria-label={t("Cancel question and stop the agent's turn")} disabled={sending} onClick={() => void decline()}>
						<X />
					</Button>
				</Tip>
				{onCollapse ? (
					<Tip label={t("Minimise")}>
						<Button variant="ghost" size="icon-sm" aria-label={t("Minimise question")} onClick={onCollapse}>
							<ChevronDown />
						</Button>
					</Tip>
				) : null}
			</div>

			<div className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3.5 pt-1.5 pb-3">
				{model.sections.map((section, i) => (
					<SectionView key={i} section={section} draft={draft} onChange={onChange} />
				))}
				{model.deck ? (
					<div className="flex flex-col gap-2">
						{model.deck.cards.map((card) => (
							<DeckCardView key={card.name} card={card} value={typeof draft[card.name] === "boolean" ? (draft[card.name] as boolean) : null} yes={model.deck?.yes ?? ""} no={model.deck?.no ?? ""} onChange={(v) => onChange(card.name, v)} />
						))}
					</div>
				) : null}
				{total === 0 ? <p className="text-xs text-muted-foreground">{t("This form has nothing to fill in; sending tells the agent you saw it.")}</p> : null}
				{error ? (
					<p role="alert" className="rounded-lg bg-danger/8 px-3 py-2 text-xs text-danger">
						{error}
					</p>
				) : null}
			</div>

			<div className="flex shrink-0 items-center gap-2 border-t bg-surface-1 px-3.5 py-2.5">
				{total > 1 ? <span className="tabular text-2xs text-subtle">{t("{answered}/{total} answered", { answered, total })}</span> : null}
				<span className="flex-1" />
				<Button variant="primary" loading={sending} onClick={() => void submit()}>
					<Send /> {t("Send")}
					<CornerDownLeft className="opacity-60" />
				</Button>
			</div>
		</section>
	);
}

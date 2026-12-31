import type { UiFormData } from "@clam/contracts";

/**
 * OMP 19 `ask` sends one HTML `<form>` (`method: "form"`). It is written by the model, so it is never put into the page as
 * markup: it is parsed here into a small model (text, lists, tables, images, diagrams and named controls) that React renders,
 * and the answer is built back from that model in the shape OMP reads (`UiFormData`, every control by name).
 */

export type SpanStyle = "code" | "strong" | "em" | "mark";
/** A run of inline text; `"\n"` is a line break. */
export interface Span {
	text: string;
	style?: SpanStyle;
}

export interface ChoiceOption {
	value: string;
	label: Span[];
	checked: boolean;
	disabled: boolean;
}

/** Radios, checkboxes or a select sharing one `name`. */
export interface ChoiceField {
	kind: "choice";
	name: string;
	/** Checkboxes or `<select multiple>`: several values. */
	multi: boolean;
	select: boolean;
	/** A single checkbox: its value when ticked, nothing otherwise. */
	lone: boolean;
	/** A free-text "Other" answer is offered (radio and checkbox groups of 2+ options without an "Other" of their own). */
	other: boolean;
	label: Span[];
	options: ChoiceOption[];
	required: boolean;
	/** What the control asks, in words (its label, the text before it, the fieldset legend, …). */
	question: string;
}

export interface TextField {
	kind: "text";
	name: string;
	/** The input type (`text`, `number`, `date`, `email`, …); `textarea` for a multi-line field. */
	type: string;
	label: Span[];
	value: string;
	placeholder: string;
	required: boolean;
	min?: string;
	max?: string;
	step?: string;
	rows: number;
	question: string;
}

export type FormField = ChoiceField | TextField;

export type FormBlock =
	| { kind: "text"; spans: Span[]; heading: boolean }
	| { kind: "list"; items: Span[][]; ordered: boolean }
	| { kind: "pre"; text: string }
	| { kind: "mermaid"; source: string }
	| { kind: "table"; rows: Span[][][]; headerRows: number }
	| { kind: "image"; src: string; alt: string }
	| { kind: "field"; field: FormField };

export interface FormSection {
	title: Span[];
	blocks: FormBlock[];
	/** A `<fieldset>`: drawn as a group with its legend. */
	fieldset: boolean;
}

/** One card of a `<booldeck>`: answered yes (`true`), no (`false`) or skipped. */
export interface DeckCard {
	name: string;
	blocks: FormBlock[];
	question: string;
}

export interface FormModel {
	sections: FormSection[];
	fields: FormField[];
	deck: { yes: string; no: string; cards: DeckCard[] } | null;
}

/** What the person has entered so far, by control name. */
export type FormDraft = Record<string, ChoiceDraft | string | boolean | null>;
export interface ChoiceDraft {
	picked: string[];
	otherOn: boolean;
	otherText: string;
}

const INLINE: Record<string, SpanStyle | null> = {
	code: "code",
	kbd: "code",
	samp: "code",
	strong: "strong",
	b: "strong",
	em: "em",
	i: "em",
	mark: "mark",
	span: null,
	a: null,
	small: null,
	u: null,
	s: null,
	sub: null,
	sup: null,
	abbr: null,
	time: null,
	q: null,
	cite: null,
	label: null,
};
const SKIPPED: Record<string, true> = { script: true, style: true, template: true, noscript: true, button: true, legend: true, head: true, title: true, meta: true, link: true, iframe: true, object: true, embed: true, video: true, audio: true };
const CONTROLS = "input,select,textarea";
/** Input types that take no answer from the person (hidden ones OMP fills in itself). */
const NOT_ANSWERABLE: Record<string, true> = { hidden: true, submit: true, reset: true, button: true, image: true, file: true };

export const spansText = (spans: readonly Span[]): string => spans.map((s) => s.text).join("").replace(/\s+/g, " ").trim();

/** Inline spans of `node`, skipping form controls (their label text stays). */
function inlineSpans(node: Node, style?: SpanStyle, out: Span[] = []): Span[] {
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === Node.TEXT_NODE) {
			const text = (child.textContent ?? "").replace(/\s+/g, " ");
			if (text !== "") out.push(style ? { text, style } : { text });
			continue;
		}
		if (!(child instanceof Element)) continue;
		const tag = child.tagName.toLowerCase();
		if (tag === "br") out.push({ text: "\n" });
		else if (tag === "input" || tag === "select" || tag === "textarea" || SKIPPED[tag]) continue;
		else inlineSpans(child, INLINE[tag] ?? style, out);
	}
	return out;
}

/** Spans with the outer whitespace trimmed (an empty result means no text). */
function trimSpans(spans: Span[]): Span[] {
	const out = spans.map((s) => ({ ...s }));
	while (out.length > 0 && (out[0] as Span).text.trim() === "" && (out[0] as Span).text !== "\n") out.shift();
	while (out.length > 0 && (out[out.length - 1] as Span).text.trim() === "") out.pop();
	if (out[0]) out[0].text = out[0].text.trimStart();
	const last = out[out.length - 1];
	if (last) last.text = last.text.trimEnd();
	return out;
}

class FormParser {
	readonly sections: FormSection[] = [];
	readonly fields: FormField[] = [];
	deck: FormModel["deck"] = null;
	private readonly groups = new Map<string, ChoiceField>();
	private section: FormSection;
	private inline: Span[] = [];

	constructor(private readonly root: ParentNode) {
		this.section = this.newSection([], false);
	}

	private newSection(title: Span[], fieldset: boolean): FormSection {
		const section: FormSection = { title, blocks: [], fieldset };
		this.sections.push(section);
		return section;
	}

	private push(block: FormBlock): void {
		this.flush();
		this.section.blocks.push(block);
	}

	private flush(): void {
		const spans = trimSpans(this.inline);
		this.inline = [];
		if (spans.length > 0) this.section.blocks.push({ kind: "text", spans, heading: false });
	}

	/** The text of `<label for="id">`, when the control has an id with such a label. */
	private labelFor(el: Element): Span[] {
		const id = el.getAttribute("id");
		if (!id) return [];
		const label = Array.from(this.root.querySelectorAll("label[for]")).find((l) => l.getAttribute("for") === id);
		return label ? trimSpans(inlineSpans(label)) : [];
	}

	walk(node: Node): void {
		for (const child of Array.from(node.childNodes)) {
			if (child.nodeType === Node.TEXT_NODE) {
				const text = (child.textContent ?? "").replace(/\s+/g, " ");
				if (text.trim() !== "") this.inline.push({ text });
				continue;
			}
			if (child instanceof Element) this.element(child);
		}
	}

	private element(el: Element): void {
		const tag = el.tagName.toLowerCase();
		if (SKIPPED[tag]) return;
		const hasControl = el.querySelector(CONTROLS) !== null;
		if (tag === "label") {
			// `<label for>` names a control elsewhere: its text is that control's label, not a paragraph.
			if (!hasControl) {
				if (!el.hasAttribute("for")) this.inline.push(...inlineSpans(el));
				return;
			}
			this.labelled(el);
			return;
		}
		if (tag in INLINE && !hasControl) {
			this.inline.push(...inlineSpans(el, INLINE[tag] ?? undefined));
			return;
		}
		if (tag === "br") {
			this.inline.push({ text: "\n" });
			return;
		}
		switch (tag) {
			case "input":
				this.input(el as HTMLInputElement, this.labelFor(el));
				return;
			case "select":
				this.select(el as HTMLSelectElement, this.labelFor(el));
				return;
			case "textarea":
				this.textarea(el as HTMLTextAreaElement, this.labelFor(el));
				return;
			case "p":
			case "h1":
			case "h2":
			case "h3":
			case "h4":
			case "h5":
			case "h6": {
				if (hasControl) break;
				const spans = trimSpans(inlineSpans(el));
				if (spans.length > 0) this.push({ kind: "text", spans, heading: tag !== "p" });
				return;
			}
			case "fieldset": {
				this.flush();
				const legend = Array.from(el.children).find((c) => c.tagName.toLowerCase() === "legend");
				const outer = this.section;
				this.section = this.newSection(legend ? trimSpans(inlineSpans(legend)) : [], true);
				this.walk(el);
				this.flush();
				// Whatever follows the fieldset continues outside it, after it.
				this.section = outer.fieldset ? outer : this.newSection([], false);
				return;
			}
			case "ul":
			case "ol": {
				if (hasControl) break;
				const items = Array.from(el.children)
					.filter((c) => c.tagName.toLowerCase() === "li")
					.map((li) => trimSpans(inlineSpans(li)))
					.filter((s) => s.length > 0);
				if (items.length > 0) this.push({ kind: "list", items, ordered: tag === "ol" });
				return;
			}
			case "pre": {
				const text = el.textContent ?? "";
				if (el.classList.contains("mermaid")) this.push({ kind: "mermaid", source: text.trim() });
				else if (text.trim() !== "") this.push({ kind: "pre", text: text.replace(/^\n/, "").replace(/\s+$/, "") });
				return;
			}
			case "table": {
				if (hasControl) break;
				const rows = Array.from(el.querySelectorAll("tr"));
				const cells = rows.map((tr) => Array.from(tr.children).map((c) => trimSpans(inlineSpans(c))));
				let headerRows = 0;
				while (headerRows < rows.length && (rows[headerRows]?.parentElement?.tagName.toLowerCase() === "thead" || Array.from(rows[headerRows]?.children ?? []).every((c) => c.tagName.toLowerCase() === "th"))) headerRows++;
				if (cells.length > 0) this.push({ kind: "table", rows: cells, headerRows });
				return;
			}
			case "img": {
				const src = el.getAttribute("src") ?? "";
				this.push({ kind: "image", src, alt: el.getAttribute("alt") ?? "" });
				return;
			}
			case "svg": {
				// Shown as an image: an SVG loaded by <img> never runs scripts or reaches the page.
				const markup = el.outerHTML.includes("xmlns=") ? el.outerHTML : el.outerHTML.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
				this.push({ kind: "image", src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`, alt: el.getAttribute("aria-label") ?? el.querySelector("title")?.textContent ?? "" });
				return;
			}
			case "booldeck": {
				this.flush();
				const cards: DeckCard[] = [];
				for (const card of Array.from(el.querySelectorAll("card"))) {
					const name = card.getAttribute("name") ?? "";
					if (!name) continue;
					const sub = new FormParser(this.root);
					sub.walk(card);
					sub.flush();
					const blocks = sub.sections.flatMap((s) => s.blocks);
					const first = blocks.find((b) => b.kind === "text");
					cards.push({ name, blocks, question: first?.kind === "text" ? spansText(first.spans) : name });
				}
				this.deck = { yes: el.getAttribute("yes") || "", no: el.getAttribute("no") || "", cards };
				return;
			}
			case "hr":
				this.flush();
				return;
			default:
				break;
		}
		// A container (div, section, li, a <p> holding controls, …): its content in order, as its own block run.
		this.flush();
		this.walk(el);
		this.flush();
	}

	/** A `<label>` wrapping its control: the label's text names it. */
	private labelled(label: Element): void {
		const control = label.querySelector(CONTROLS);
		if (!control) return;
		const spans = trimSpans(inlineSpans(label));
		const tag = control.tagName.toLowerCase();
		if (tag === "input") this.input(control as HTMLInputElement, spans);
		else if (tag === "select") this.select(control as HTMLSelectElement, spans);
		else this.textarea(control as HTMLTextAreaElement, spans);
	}

	private input(el: HTMLInputElement, label: Span[]): void {
		const type = (el.getAttribute("type") ?? "text").toLowerCase();
		const name = el.getAttribute("name") ?? "";
		if (!name || NOT_ANSWERABLE[type]) return;
		if (type === "radio" || type === "checkbox") {
			const key = `${type}\u0000${name}`;
			let field = this.groups.get(key);
			if (!field) {
				field = { kind: "choice", name, multi: type === "checkbox", select: false, lone: false, other: false, label: [], options: [], required: false, question: "" };
				this.groups.set(key, field);
				this.addField(field);
			}
			const value = el.getAttribute("value") ?? "on";
			field.options.push({ value, label: label.length > 0 ? label : [{ text: value }], checked: el.hasAttribute("checked"), disabled: el.hasAttribute("disabled") });
			if (el.hasAttribute("required")) field.required = true;
			return;
		}
		this.addField({
			kind: "text",
			name,
			type,
			label,
			value: el.getAttribute("value") ?? "",
			placeholder: el.getAttribute("placeholder") ?? "",
			required: el.hasAttribute("required"),
			...(el.hasAttribute("min") ? { min: el.getAttribute("min") as string } : {}),
			...(el.hasAttribute("max") ? { max: el.getAttribute("max") as string } : {}),
			...(el.hasAttribute("step") ? { step: el.getAttribute("step") as string } : {}),
			rows: 1,
			question: "",
		});
	}

	private select(el: HTMLSelectElement, label: Span[]): void {
		const name = el.getAttribute("name") ?? "";
		if (!name) return;
		const options = Array.from(el.querySelectorAll("option")).map((o) => {
			const text = (o.textContent ?? "").replace(/\s+/g, " ").trim();
			return { value: o.getAttribute("value") ?? text, label: [{ text }], checked: o.hasAttribute("selected"), disabled: o.hasAttribute("disabled") };
		});
		this.addField({ kind: "choice", name, multi: el.hasAttribute("multiple"), select: true, lone: false, other: false, label, options, required: el.hasAttribute("required"), question: "" });
	}

	private textarea(el: HTMLTextAreaElement, label: Span[]): void {
		const name = el.getAttribute("name") ?? "";
		if (!name) return;
		const rows = Number(el.getAttribute("rows"));
		this.addField({
			kind: "text",
			name,
			type: "textarea",
			label,
			value: (el.textContent ?? "").replace(/^\n/, ""),
			placeholder: el.getAttribute("placeholder") ?? "",
			required: el.hasAttribute("required"),
			rows: Number.isFinite(rows) && rows > 0 ? Math.min(rows, 12) : 3,
			question: "",
		});
	}

	private addField(field: FormField): void {
		this.fields.push(field);
		this.push({ kind: "field", field });
	}

	finish(): FormModel {
		this.flush();
		for (const section of this.sections) {
			let before = "";
			for (const block of section.blocks) {
				if (block.kind === "text") before = spansText(block.spans);
				if (block.kind !== "field") continue;
				const field = block.field;
				if (field.kind === "choice" && !field.select) {
					field.lone = field.multi && field.options.length === 1;
					field.other = field.options.length >= 2 && !field.options.some((o) => /^\s*other\b/i.test(spansText(o.label)));
				}
				const lone = field.kind === "choice" && field.options.length === 1 ? spansText((field.options[0] as ChoiceOption).label) : "";
				field.question = spansText(field.label) || before || spansText(section.title) || lone || field.name;
			}
		}
		return { sections: this.sections.filter((s) => s.blocks.length > 0 || s.title.length > 0), fields: this.fields, deck: this.deck };
	}
}

export function parseForm(html: string): FormModel {
	const doc = new DOMParser().parseFromString(html, "text/html");
	const root = doc.querySelector("form") ?? doc.body;
	const parser = new FormParser(doc);
	parser.walk(root);
	return parser.finish();
}

/** The form as the agent prefilled it: checked options, selected options (a plain select falls back to its first option), values. */
export function initialFormDraft(model: FormModel): FormDraft {
	const draft: FormDraft = {};
	for (const field of model.fields) {
		if (field.kind === "text") {
			draft[field.name] = field.value;
			continue;
		}
		const enabled = field.options.filter((o) => !o.disabled);
		let picked = enabled.filter((o) => o.checked).map((o) => o.value);
		if (!field.multi && picked.length > 1) picked = picked.slice(-1);
		if (field.select && !field.multi && picked.length === 0 && enabled[0]) picked = [enabled[0].value];
		draft[field.name] = { picked, otherOn: false, otherText: "" };
	}
	for (const card of model.deck?.cards ?? []) draft[card.name] = null;
	return draft;
}

export function choiceDraft(draft: FormDraft, name: string): ChoiceDraft {
	const value = draft[name];
	return value !== null && typeof value === "object" ? value : { picked: [], otherOn: false, otherText: "" };
}

/** Tick or pick one option. A single choice replaces the pick (and leaves "Other"); picking it again keeps it. */
export function pickChoice(field: ChoiceField, current: ChoiceDraft, value: string): ChoiceDraft {
	if (field.multi) {
		const picked = current.picked.includes(value) ? current.picked.filter((v) => v !== value) : field.options.filter((o) => o.value === value || current.picked.includes(o.value)).map((o) => o.value);
		return { ...current, picked };
	}
	return { picked: [value], otherOn: false, otherText: current.otherText };
}

export function toggleChoiceOther(field: ChoiceField, current: ChoiceDraft): ChoiceDraft {
	if (field.multi) return { ...current, otherOn: !current.otherOn };
	return current.otherOn ? { ...current, otherOn: false } : { picked: [], otherOn: true, otherText: current.otherText };
}

/**
 * The answer OMP reads: every control by name (OMP fills nothing in for an omitted one). A single choice left empty and an
 * unticked lone checkbox are omitted, as a browser would; a skipped card too.
 */
export function toFormData(model: FormModel, draft: FormDraft): UiFormData {
	const data: UiFormData = {};
	for (const field of model.fields) {
		if (field.kind === "text") {
			const raw = typeof draft[field.name] === "string" ? (draft[field.name] as string) : "";
			if (field.type === "number" || field.type === "range") {
				const n = raw.trim() === "" ? Number.NaN : Number(raw);
				data[field.name] = Number.isFinite(n) ? n : raw.trim();
			} else {
				data[field.name] = raw;
			}
			continue;
		}
		const choice = choiceDraft(draft, field.name);
		const other = field.other && choice.otherOn ? choice.otherText.trim() : "";
		if (field.lone) {
			if (choice.picked[0] !== undefined) data[field.name] = choice.picked[0];
		} else if (field.multi) {
			data[field.name] = other ? [...choice.picked, other] : [...choice.picked];
		} else if (other) {
			data[field.name] = other;
		} else if (choice.picked[0] !== undefined) {
			data[field.name] = choice.picked[0];
		}
	}
	for (const card of model.deck?.cards ?? []) {
		const value = draft[card.name];
		if (typeof value === "boolean") data[card.name] = value;
	}
	return data;
}

/** One line per question of the form (pending tool card, notifications). */
export function formQuestions(model: FormModel): string[] {
	return [...model.fields.map((f) => f.question), ...(model.deck?.cards ?? []).map((c) => c.question)];
}

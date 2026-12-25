import { Person } from "./people";

const FRESH_FOR = 2600;

interface Mark {
  id: string;
  colour: number;
}

/**
 * Shows who changed which lines. A new change tints its lines and carries the
 * person's name for a moment. After that a thin edge in their colour stays.
 */
export class EditMarks {
  private marks: Mark[] = [];
  private fresh: Mark | null = null;
  private timer: number | undefined;
  private tag: { widget: any; node: HTMLElement } | null = null;

  constructor(private monaco: any, private editor: any) {}

  private options(colour: number, fresh: boolean) {
    return {
      isWholeLine: true,
      className: fresh ? `edit-fresh pc${colour}` : undefined,
      linesDecorationsClassName: `edit-edge pc${colour}`,
      stickiness: this.monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
    };
  }

  private set(oldIds: string[], next: { range: any; options: any }[]): string[] {
    return this.editor.getModel()?.deltaDecorations(oldIds, next) ?? [];
  }

  /** Takes these lines away from whoever changed them before. */
  clear(first: number, last: number) {
    const model = this.editor.getModel();
    if (!model) return;
    const kept: Mark[] = [];
    for (const mark of this.marks) {
      const range = model.getDecorationRange(mark.id);
      if (!range) continue;
      if (range.endLineNumber < first || range.startLineNumber > last) {
        kept.push(mark);
        continue;
      }
      const parts: [number, number][] = [];
      if (range.startLineNumber < first) parts.push([range.startLineNumber, first - 1]);
      if (range.endLineNumber > last) parts.push([last + 1, range.endLineNumber]);
      const ids = this.set([mark.id], parts.map(([a, b]) => ({ range: new this.monaco.Range(a, 1, b, 1), options: this.options(mark.colour, false) })));
      ids.forEach((id) => kept.push({ id, colour: mark.colour }));
      if (this.fresh === mark) this.fresh = null;
    }
    this.marks = kept;
  }

  show(person: Person, first: number, last: number) {
    this.settle();
    this.clear(first, last);
    const [id] = this.set([], [{ range: new this.monaco.Range(first, 1, last, 1), options: this.options(person.colour, true) }]);
    if (!id) return;
    this.fresh = { id, colour: person.colour };
    this.marks.push(this.fresh);
    this.showName(person, last);
    this.timer = window.setTimeout(() => this.settle(), FRESH_FOR);
  }

  private showName(person: Person, line: number) {
    const node = document.createElement("div");
    node.className = `edit-name pc${person.colour}`;
    node.textContent = person.name; // textContent: a name can hold anything
    const { ContentWidgetPositionPreference } = this.monaco.editor;
    const position = { lineNumber: line, column: this.editor.getModel().getLineMaxColumn(line) };
    const widget = {
      getId: () => "edit-name",
      getDomNode: () => node,
      getPosition: () => ({ position, preference: [ContentWidgetPositionPreference.EXACT] }),
    };
    this.editor.addContentWidget(widget);
    this.tag = { widget, node };
  }

  /** Turns the newest mark into a plain edge. */
  private settle() {
    window.clearTimeout(this.timer);
    if (this.tag) this.editor.removeContentWidget(this.tag.widget);
    this.tag = null;
    const mark = this.fresh;
    this.fresh = null;
    const range = mark && this.editor.getModel()?.getDecorationRange(mark.id);
    if (!mark || !range) return;
    [mark.id] = this.set([mark.id], [{ range, options: this.options(mark.colour, false) }]);
  }

  dispose() {
    window.clearTimeout(this.timer);
  }
}

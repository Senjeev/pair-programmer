import React, { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import { useAutocomplete } from "../hooks/useAutocomplete";
import { useDebouncedTyping } from "../hooks/useDebouncedTyping";
import { TextChange, applyChanges, findChange, linesOf } from "../lib/applyRemoteChange";
import { SharedText } from "../lib/sharedText";
import { useTheme } from "../ui/theme";
import { EditMarks } from "./editMarks";
import { defineThemes } from "./monacoThemes";
import { Person } from "./people";

export interface EditorHandle {
  goTo: (line: number) => void;
  type: (text: string) => void;
  blur: () => void;
}

interface EditorPaneProps {
  shared: SharedText;
  readOnly: boolean;
  phone: boolean;
  personOf: (name: string) => Person | null;
  /** Someone else changed the text, last on this line. */
  onOthersChange: (name: string, line: number) => void;
  /** An edit would have made the text too long. It is taken back. */
  onTooLong: () => void;
  onTyping: (typing: boolean) => void;
  onCursor: (line: number, column: number) => void;
  onFocusChange: (focused: boolean) => void;
  onVisibleLines: (first: number, last: number) => void;
}

const FONT = '"JetBrains Mono", Consolas, ui-monospace, monospace';

const EditorPane = forwardRef<EditorHandle, EditorPaneProps>((props, ref) => {
  const { shared, readOnly, phone, onTyping } = props;
  const editorRef = useRef<any>(null);
  const marksRef = useRef<EditMarks | null>(null);
  const stopRef = useRef<() => void>(() => {});
  const callbacks = useRef(props);
  callbacks.current = props;
  const [theme] = useTheme();

  const { init: initAutocomplete, fetchSuggestions } = useAutocomplete();
  const { handleEdit, clear } = useDebouncedTyping(
    onTyping,
    (editor) => {
      const position = editor.getPosition();
      const model = editor.getModel();
      if (position && model) fetchSuggestions(model.getWordUntilPosition(position).word);
    },
    400
  );
  const typed = useRef(handleEdit);
  typed.current = handleEdit;

  useEffect(
    () => () => {
      clear();
      stopRef.current();
      marksRef.current?.dispose();
    },
    [clear]
  );

  useImperativeHandle(ref, () => ({
    goTo: (line) => editorRef.current?.revealLineInCenter(line, 0),
    type: (text) => editorRef.current?.trigger("symbols", "type", { text }),
    blur: () => (document.activeElement as HTMLElement | null)?.blur(),
  }), []);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    marksRef.current = new EditMarks(monaco, editor);
    initAutocomplete(monaco, editor);
    // Monaco measures letters once. If the font arrives later, the cursor would be off.
    document.fonts?.load(`14px ${FONT}`).then(() => monaco.editor.remeasureFonts()).catch(() => {});

    const reportLines = () => {
      const ranges = editor.getVisibleRanges();
      if (ranges.length) callbacks.current.onVisibleLines(ranges[0].startLineNumber, ranges[ranges.length - 1].endLineNumber);
    };
    editor.onDidChangeCursorPosition((e) => callbacks.current.onCursor(e.position.lineNumber, e.position.column));
    editor.onDidScrollChange(reportLines);
    editor.onDidLayoutChange(reportLines);
    editor.onDidContentSizeChange(reportLines);
    editor.onDidFocusEditorText(() => callbacks.current.onFocusChange(true));
    editor.onDidBlurEditorText(() => callbacks.current.onFocusChange(false));

    const model = editor.getModel() as any;
    // Positions must be the same for everyone, so a line end is always one character.
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    // Every way to undo (keys, menu, commands) ends here. The editor's own
    // history would mix up my changes with those of others.
    model.undo = () => shared.undo();
    model.redo = () => shared.redo();
    model.canUndo = () => shared.canUndo();
    model.canRedo = () => shared.canRedo();

    let following = false; // the editor is being changed to match the shared text
    const follow = (changes: TextChange[]) => {
      following = true;
      try {
        applyChanges(editor, changes);
      } finally {
        following = false;
      }
    };
    const catchUp = () => {
      const change = findChange(editor.getValue(), shared.value);
      if (change) follow([change]);
    };
    catchUp();

    let selections = editor.getSelections();
    let takingBack = false;
    editor.onDidChangeCursorSelection(() => {
      if (!takingBack) selections = editor.getSelections();
    });
    /** The editor cannot be changed while it reports a change, so this runs right after. */
    const takeBack = () => {
      if (editor.getModel()) {
        catchUp();
        if (selections) editor.setSelections(selections);
      }
      takingBack = false;
    };
    editor.onDidChangeModelContent((e) => {
      if (following || takingBack) return;
      const changes = e.changes
        .map((c) => ({ start: c.rangeOffset, end: c.rangeOffset + c.rangeLength, text: c.text.replace(/\r\n?/g, "\n") }))
        .sort((a, b) => a.start - b.start);
      if (!shared.change(changes)) {
        takingBack = true;
        Promise.resolve().then(takeBack);
        callbacks.current.onTooLong();
        return;
      }
      // Never expected. But places would no longer match, so the shared text wins.
      if (editor.getValue() !== shared.value) Promise.resolve().then(catchUp);
      // Lines you changed yourself are no longer theirs.
      e.changes.forEach((c) => marksRef.current?.clear(c.range.startLineNumber, c.range.startLineNumber + c.text.split("\n").length - 1));
      typed.current(editor);
    });

    stopRef.current = shared.listen((changes, origin) => {
      if (origin === "me" || !changes.length) return;
      const wasEmpty = !model.getValueLength();
      follow(changes);
      const [first, last] = linesOf(shared.value, changes);
      if (origin === "undo") {
        const end = changes[0].start + changes[0].text.length;
        editor.setPosition(model.getPositionAt(end));
        editor.revealPositionInCenterIfOutsideViewport(model.getPositionAt(end));
        marksRef.current?.clear(first, last);
        typed.current(editor);
      } else if (origin) {
        const from = callbacks.current.personOf(origin.sender);
        if (from) marksRef.current?.show(from, first, last);
        callbacks.current.onOthersChange(origin.sender, last);
      } else if (wasEmpty) {
        editor.setPosition({ lineNumber: 1, column: 1 });
      }
    });
    reportLines();
  };

  return (
    <Editor
      defaultLanguage="python"
      defaultValue=""
      theme={theme === "dark" ? "pair-dark" : "pair-light"}
      beforeMount={defineThemes}
      onMount={handleMount}
      loading={null}
      options={{
        ariaLabel: "Shared Python file",
        placeholder: "Start coding…",
        readOnly,
        readOnlyMessage: { value: "Editing is paused until the connection is back." },
        minimap: { enabled: false },
        tabSize: 2,
        insertSpaces: true,
        fontFamily: FONT,
        fontLigatures: false,
        fontSize: phone ? 14 : 14.5,
        lineHeight: phone ? 23 : 24,
        padding: { top: 12, bottom: 140 },
        lineNumbersMinChars: phone ? 3 : 4,
        lineDecorationsWidth: phone ? 12 : 14,
        scrollbar: { horizontalScrollbarSize: 8, verticalScrollbarSize: 10 },
        glyphMargin: false,
        // Coloured brackets would look like people.
        bracketPairColorization: { enabled: false },
        folding: !phone,
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        overviewRulerBorder: false,
        scrollBeyondLastLine: false,
        fixedOverflowWidgets: true,
        automaticLayout: true,
      }}
    />
  );
});

export default EditorPane;

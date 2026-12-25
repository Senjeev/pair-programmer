import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import { useAutocomplete } from "../hooks/useAutocomplete";
import { useDebouncedTyping } from "../hooks/useDebouncedTyping";
import { applyRemoteChange } from "../lib/applyRemoteChange";
import { useTheme } from "../ui/theme";
import { EditMarks } from "./editMarks";
import { defineThemes } from "./monacoThemes";
import { Person } from "./people";

export interface EditorHandle {
  /** Puts in someone else's text. Returns what the editor now shows and the last changed line. */
  receive: (code: string, from: Person | null) => { text: string; line: number | null } | null;
  goTo: (line: number) => void;
  type: (text: string) => void;
  blur: () => void;
}

interface EditorPaneProps {
  code: string;
  readOnly: boolean;
  phone: boolean;
  onEdit: (code: string) => void;
  onTyping: (typing: boolean) => void;
  onCursor: (line: number, column: number) => void;
  onFocusChange: (focused: boolean) => void;
  onVisibleLines: (first: number, last: number) => void;
}

const FONT = '"JetBrains Mono", Consolas, ui-monospace, monospace';

const EditorPane = forwardRef<EditorHandle, EditorPaneProps>((props, ref) => {
  const { code, readOnly, phone, onTyping } = props;
  const editorRef = useRef<any>(null);
  const marksRef = useRef<EditMarks | null>(null);
  const applyingRemoteRef = useRef(false);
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

  useEffect(
    () => () => {
      clear();
      marksRef.current?.dispose();
    },
    [clear]
  );

  useImperativeHandle(ref, () => ({
    receive(text, from) {
      applyingRemoteRef.current = true;
      try {
        const applied = applyRemoteChange(editorRef.current, text);
        if (!applied) return null;
        if (applied.lines && from) marksRef.current?.show(from, applied.lines[0], applied.lines[1]);
        return { text: applied.text, line: applied.lines && applied.lines[1] };
      } finally {
        applyingRemoteRef.current = false;
      }
    },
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
    editor.onDidChangeModelContent((e) => {
      if (applyingRemoteRef.current) return;
      // Lines you changed yourself are no longer theirs.
      e.changes.forEach((c) => marksRef.current?.clear(c.range.startLineNumber, c.range.startLineNumber + c.text.split("\n").length - 1));
    });
    reportLines();
  };

  const handleChange = useCallback((value: string | undefined) => {
    // Someone else's change: sending it back would loop.
    if (applyingRemoteRef.current) return;
    callbacks.current.onEdit(value ?? "");
    if (editorRef.current) handleEdit(editorRef.current);
  }, [handleEdit]);

  return (
    <Editor
      defaultLanguage="python"
      value={code}
      theme={theme === "dark" ? "pair-dark" : "pair-light"}
      beforeMount={defineThemes}
      onChange={handleChange}
      onMount={handleMount}
      loading={null}
      options={{
        ariaLabel: "Shared Python file",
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

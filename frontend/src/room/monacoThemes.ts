/** The same colours as styles/tokens.css. Muted, so that people stand out. */
export function defineThemes(monaco: any) {
  const theme = (base: string, c: Record<string, string>) => ({
    base,
    inherit: true,
    rules: [
      { token: "", foreground: c.ink },
      { token: "keyword", foreground: c.keyword },
      { token: "string", foreground: c.string },
      { token: "string.escape", foreground: c.string },
      { token: "number", foreground: c.number },
      { token: "comment", foreground: c.comment },
      { token: "tag", foreground: c.keyword },
      { token: "delimiter", foreground: c.ink2 },
    ],
    colors: {
      "editor.background": `#${c.editor}`,
      "editor.foreground": `#${c.ink}`,
      "editorCursor.foreground": `#${c.ink}`,
      "editorLineNumber.foreground": `#${c.ink3}`,
      "editorLineNumber.activeForeground": `#${c.ink}`,
      "editor.lineHighlightBackground": "#00000000",
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": `#${c.focus}48`,
      "editor.inactiveSelectionBackground": `#${c.focus}28`,
      "editorSuggestWidget.background": `#${c.overlay}`,
      "editorSuggestWidget.border": `#${c.line}`,
      "editorSuggestWidget.foreground": `#${c.ink}`,
      "editorSuggestWidget.selectedBackground": `#${c.hover}`,
      "editorSuggestWidget.selectedForeground": `#${c.ink}`,
      "editorSuggestWidget.highlightForeground": `#${c.focus}`,
      "editorSuggestWidget.focusHighlightForeground": `#${c.focus}`,
      "editorWidget.background": `#${c.overlay}`,
      "editorWidget.border": `#${c.line}`,
      ...[1, 2, 3, 4, 5, 6].reduce((all, n) => ({ ...all, [`editorBracketHighlight.foreground${n}`]: `#${c.ink2}` }), {}),
      "scrollbar.shadow": "#00000000",
    },
  });
  monaco.editor.defineTheme("pair-dark", theme("vs-dark", {
    editor: "121418", overlay: "252932", hover: "343a46", line: "454b58", ink: "eceef2", ink2: "adb3bf", ink3: "8f96a4", focus: "8fb4ff",
    keyword: "9db8de", string: "a9c49f", number: "d6b98f", comment: "7f8796",
  }));
  monaco.editor.defineTheme("pair-light", theme("vs", {
    editor: "ffffff", overlay: "ffffff", hover: "e3e6ec", line: "a9afbb", ink: "16181d", ink2: "4b5260", ink3: "646c7a", focus: "2460d8",
    keyword: "335a94", string: "3f6a35", number: "855d23", comment: "6a7280",
  }));
}

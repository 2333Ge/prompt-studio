import type { Extension } from "@codemirror/state";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

const variableMatcher = new MatchDecorator({
  regexp: /\{\{\s*[\p{L}_][\p{L}\p{N}_-]*\s*\}\}/gu,
  decoration: Decoration.mark({ class: "cm-prompt-var" }),
});

export const variableHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = variableMatcher.createDeco(view);
    }

    update(update: ViewUpdate) {
      this.decorations = variableMatcher.updateDeco(update, this.decorations);
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
  },
);

const sharedLayoutTheme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "14px",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily:
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
    lineHeight: "1.6",
  },
  ".cm-content": {
    padding: "12px 0",
  },
  ".cm-gutters": {
    borderRight: "1px solid var(--border)",
  },
});

const lightTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "var(--background)",
      color: "var(--foreground)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--muted)",
      color: "var(--muted-foreground)",
    },
    ".cm-activeLine": {
      backgroundColor: "color-mix(in oklch, var(--muted) 55%, transparent)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "color-mix(in oklch, var(--accent) 80%, transparent)",
    },
    ".cm-cursor": {
      borderLeftColor: "var(--foreground)",
    },
  },
  { dark: false },
);

const darkThemeOverrides = EditorView.theme(
  {
    "&": {
      backgroundColor: "#1e1e1e",
    },
    ".cm-gutters": {
      backgroundColor: "#1e1e1e",
      borderRightColor: "rgba(255, 255, 255, 0.08)",
    },
  },
  { dark: true },
);

export function buildThemeExtensions(isDark: boolean): Extension[] {
  if (isDark) {
    return [sharedLayoutTheme, oneDark, darkThemeOverrides];
  }
  return [
    sharedLayoutTheme,
    lightTheme,
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  ];
}

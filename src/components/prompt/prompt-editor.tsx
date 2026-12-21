"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { useTheme } from "next-themes";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { buildThemeExtensions, variableHighlightPlugin } from "@/lib/codemirror/extensions";

const CHANGE_DEBOUNCE_MS = 150;

export interface PromptEditorHandle {
  insertText: (text: string) => void;
  focus: () => void;
  getValue: () => string;
  flush: () => void;
}

interface PromptEditorProps {
  defaultValue: string;
  onChange: (value: string) => void;
  onReady?: (handle: PromptEditorHandle) => void;
  onSave?: () => void;
  readOnly?: boolean;
}

const PromptEditor = forwardRef<PromptEditorHandle, PromptEditorProps>(function PromptEditor(
  { defaultValue, onChange, onReady, onSave, readOnly = false },
  ref,
) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef(new Compartment());
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialValueRef = useRef(defaultValue);
  const initialIsDarkRef = useRef(isDark);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onReadyRef = useRef(onReady);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;
  onReadyRef.current = onReady;

  const flushRef = useRef<() => void>(() => {});
  flushRef.current = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const view = viewRef.current;
    if (!view) return;
    onChangeRef.current(view.state.doc.toString());
  };

  const handleRef = useRef<PromptEditorHandle>({
    insertText(text: string) {
      const view = viewRef.current;
      if (!view) return;
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
      view.focus();
      flushRef.current();
    },
    focus() {
      viewRef.current?.focus();
    },
    getValue() {
      return viewRef.current?.state.doc.toString() ?? initialValueRef.current;
    },
    flush() {
      flushRef.current();
    },
  });

  useImperativeHandle(ref, () => handleRef.current);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const themeCompartment = themeCompartmentRef.current;
    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        markdown(),
        variableHighlightPlugin,
        themeCompartment.of(buildThemeExtensions(initialIsDarkRef.current)),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          {
            key: "Mod-s",
            run: () => {
              flushRef.current();
              onSaveRef.current?.();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          if (debounceTimerRef.current) {
            clearTimeout(debounceTimerRef.current);
          }
          debounceTimerRef.current = setTimeout(() => {
            debounceTimerRef.current = null;
            onChangeRef.current(update.state.doc.toString());
          }, CHANGE_DEBOUNCE_MS);
        }),
        EditorView.domEventHandlers({
          blur: () => {
            if (debounceTimerRef.current) {
              flushRef.current();
            }
          },
        }),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;
    onReadyRef.current?.(handleRef.current);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        onChangeRef.current(view.state.doc.toString());
      }
      view.destroy();
      viewRef.current = null;
    };
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(buildThemeExtensions(isDark)),
    });
  }, [isDark]);

  return <div ref={containerRef} className="h-full w-full overflow-hidden" />;
});

export default PromptEditor;

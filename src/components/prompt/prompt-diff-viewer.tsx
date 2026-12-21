"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { markdown } from "@codemirror/lang-markdown";
import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { buildThemeExtensions, variableHighlightPlugin } from "@/lib/codemirror/extensions";

interface PromptDiffViewerProps {
  original: string;
  modified: string;
}

export default function PromptDiffViewer({ original, modified }: PromptDiffViewerProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const extensions = [
      lineNumbers(),
      EditorView.lineWrapping,
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      markdown(),
      variableHighlightPlugin,
      ...buildThemeExtensions(isDark),
    ];

    const mergeView = new MergeView({
      parent,
      a: {
        doc: modified,
        extensions,
      },
      b: {
        doc: original,
        extensions,
      },
      gutter: true,
      highlightChanges: true,
      collapseUnchanged: { margin: 3, minSize: 4 },
    });

    return () => {
      mergeView.destroy();
    };
  }, [original, modified, isDark]);

  return <div ref={containerRef} className="h-full w-full overflow-auto" />;
}

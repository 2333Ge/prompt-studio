"use client";

import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function serializeOptions(options: string[] | undefined): string {
  return (options ?? []).join(", ");
}

function parseOptions(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

interface SelectOptionsInputProps {
  options: string[] | undefined;
  onChange: (options: string[]) => void;
}

export function SelectOptionsInput({ options, onChange }: SelectOptionsInputProps) {
  const serialized = serializeOptions(options);
  const [text, setText] = useState(serialized);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setText(serialized);
  }, [serialized]);

  return (
    <div className="space-y-2">
      <Label>选项（逗号分隔）</Label>
      <Input
        value={text}
        placeholder="如：苹果, 香蕉, 橙子"
        onFocus={() => {
          focusedRef.current = true;
        }}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          onChange(parseOptions(next));
        }}
        onBlur={() => {
          focusedRef.current = false;
          const parsed = parseOptions(text);
          setText(serializeOptions(parsed));
          onChange(parsed);
        }}
      />
    </div>
  );
}

import { cn, formatBytes, formatGib } from "@/lib/utils";

export function QuotaBar({
  usedBytes,
  limitBytes,
  unit = "bytes",
}: {
  usedBytes: number;
  limitBytes: number;
  unit?: "bytes" | "gb";
}) {
  const ratio = limitBytes > 0 ? usedBytes / limitBytes : 0;
  const pct = Math.min(100, ratio * 100);
  const tone =
    ratio >= 0.9 ? "bg-destructive" : ratio >= 0.7 ? "bg-yellow-500" : "bg-primary";
  const format = unit === "gb" ? formatGib : formatBytes;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{format(usedBytes)}</span>
        <span className="text-muted-foreground">/ {format(limitBytes)} 免费额度</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full transition-all", tone)} style={{ width: `${pct}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{(ratio * 100).toFixed(1)}%</p>
    </div>
  );
}

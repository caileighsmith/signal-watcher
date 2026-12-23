import type { StoryResponse } from "@/lib/types";

const STYLES: Record<StoryResponse["confidence"], string> = {
  unconfirmed: "bg-zinc-700 text-zinc-300",
  multiple: "bg-amber-800 text-amber-200",
  widely_reported: "bg-green-800 text-green-200",
};

const LABELS: Record<StoryResponse["confidence"], string> = {
  unconfirmed: "Unconfirmed",
  multiple: "Multiple sources",
  widely_reported: "Widely reported",
};

export function ConfidenceBadge({ confidence }: { confidence: StoryResponse["confidence"] }) {
  return (
    <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${STYLES[confidence]}`}>
      {LABELS[confidence]}
    </span>
  );
}

interface Props {
  confidence: "unconfirmed" | "multiple" | "widely_reported" | string;
  className?: string;
}

const CONF: Record<string, { label: string; bg: string; color: string }> = {
  widely_reported: {
    label: "Widely reported",
    bg: "var(--conf-widely-bg)",
    color: "var(--conf-widely-ink)",
  },
  multiple: {
    label: "Multiple",
    bg: "var(--conf-multi-bg)",
    color: "var(--ink)",
  },
  unconfirmed: {
    label: "Unconfirmed",
    bg: "transparent",
    color: "var(--ink-muted)",
  },
};

export function ConfidenceCell({ confidence, className = "" }: Props) {
  const c = CONF[confidence] ?? CONF.unconfirmed;
  return (
    <span
      className={className}
      style={{ background: c.bg, color: c.color }}
    >
      {c.label}
    </span>
  );
}

/** Colour token for the outlet-count badge (phone card or table). */
export function confidenceStyle(confidence: string): { background: string; color: string } {
  const c = CONF[confidence] ?? CONF.unconfirmed;
  return { background: c.bg, color: c.color };
}

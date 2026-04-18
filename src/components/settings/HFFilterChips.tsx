import { Badge } from "@bonobo/ui";

interface FilterOption {
  value: string;
  label: string;
}

const FILTER_OPTIONS: FilterOption[] = [
  { value: "gguf", label: "GGUF" },
  { value: "vision", label: "Vision" },
  { value: "reasoning", label: "Reasoning" },
  { value: "unsloth", label: "Unsloth" },
];

interface Props {
  active: string[];
  onChange: (active: string[]) => void;
}

export function HFFilterChips({ active, onChange }: Props) {
  const toggle = (value: string) => {
    if (active.includes(value)) {
      onChange(active.filter((v) => v !== value));
    } else {
      onChange([...active, value]);
    }
  };

  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {FILTER_OPTIONS.map((opt) => (
        <Badge
          key={opt.value}
          style={{ cursor: "pointer" }}
          variant={active.includes(opt.value) ? "filled" : "outline"}
          onClick={() => toggle(opt.value)}
        >
          {opt.label}
        </Badge>
      ))}
    </div>
  );
}

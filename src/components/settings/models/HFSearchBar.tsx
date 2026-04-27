import { TextInput } from "@bonobo/ui";
import { IconSearch } from "@tabler/icons-react";
import { useState, useEffect } from "react";

interface Props {
  value: string;
  onChange: (value: string) => void;
  debounce?: boolean;
}

export function HFSearchBar({ value, onChange, debounce = true }: Props) {
  const [localValue, setLocalValue] = useState(value);

  useEffect(() => {
    if (!debounce) return;
    const timer = setTimeout(() => {
      if (localValue !== value) onChange(localValue);
    }, 300);
    return () => clearTimeout(timer);
  }, [localValue, onChange, value, debounce]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.currentTarget.value;
    setLocalValue(v);
    if (!debounce) onChange(v);
  };

  return (
    <TextInput
      placeholder="Search models (e.g., Qwen, Llama, Mistral)..."
      leftSection={<IconSearch size={14} />}
      value={localValue}
      onChange={handleChange}
      size="sm"
    />
  );
}

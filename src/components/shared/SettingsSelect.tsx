import {
  type SelectHTMLAttributes,
  forwardRef,
  useState,
  useRef,
  useEffect,
  useCallback,
  type ReactNode,
  type ReactElement,
} from "react";
import classes from "./SettingsSelect.module.css";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface RenderOptionArg {
  option: SelectOption;
}

interface SettingsSelectProps extends Omit<SelectHTMLAttributes<HTMLInputElement>, "size" | "onChange" | "value"> {
  label?: string;
  error?: string;
  hint?: string;
  options: SelectOption[];
  placeholder?: string;
  value?: string;
  onChange?: (value: string) => void;
  searchable?: boolean;
  allowDeselect?: boolean;
  renderOption?: (arg: RenderOptionArg) => ReactElement | string;
  rightSection?: ReactNode;
  size?: "xs" | "sm" | "md";
}

export const SettingsSelect = forwardRef<HTMLInputElement, SettingsSelectProps>(
  (
    {
      label,
      error,
      hint,
      options,
      placeholder,
      value,
      onChange,
      searchable = false,
      allowDeselect = true,
      renderOption,
      rightSection,
      size = "xs",
      className,
      id,
      style,
      disabled,
      ...props
    },
    _ref,
  ) => {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");
    const [highlighted, setHighlighted] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const selectId = id ?? `settings-select-${label?.toLowerCase().replace(/\s+/g, "-")}`;

    const selectedOption = options.find((o) => o.value === value);

    const filteredOptions = searchable
      ? options.filter((o) => o.label.toLowerCase().includes(search.toLowerCase()))
      : options;

    const handleSelect = useCallback(
      (val: string) => {
        if (allowDeselect && val === value) {
          onChange?.("");
        } else {
          onChange?.(val);
        }
        setOpen(false);
        setSearch("");
        inputRef.current?.blur();
      },
      [allowDeselect, value, onChange],
    );

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (!open) {
        if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
          setOpen(true);
          setHighlighted(0);
        }
        return;
      }

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          setHighlighted((h) => Math.min(h + 1, filteredOptions.length - 1));
          break;
        case "ArrowUp":
          e.preventDefault();
          setHighlighted((h) => Math.max(h - 1, 0));
          break;
        case "Enter":
          e.preventDefault();
          if (filteredOptions[highlighted] && !filteredOptions[highlighted].disabled) {
            handleSelect(filteredOptions[highlighted].value);
          }
          break;
        case "Escape":
          setOpen(false);
          setSearch("");
          inputRef.current?.blur();
          break;
      }
    };

    useEffect(() => {
      if (open && listRef.current) {
        const item = listRef.current.children[highlighted] as HTMLElement;
        item?.scrollIntoView({ block: "nearest" });
      }
    }, [highlighted, open]);

    useEffect(() => {
      const handleClickOutside = (e: MouseEvent) => {
        if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
          setOpen(false);
          setSearch("");
        }
      };
      if (open) {
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
      }
    }, [open]);

    const sizeClass = classes[`size_${size}`];

    return (
      <div className={classes.wrapper} style={style} ref={containerRef}>
        {label && (
          <label htmlFor={selectId} className={classes.label}>
            {label}
          </label>
        )}
        <div className={classes.selectContainer}>
          {searchable && open ? (
            <input
              ref={inputRef}
              id={selectId}
              type="text"
              className={`${classes.searchInput} ${sizeClass} ${error ? classes.inputError : ""}`}
              placeholder={selectedOption?.label ?? placeholder ?? "Search..."}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setHighlighted(0);
              }}
              onKeyDown={handleKeyDown}
              onBlur={() => {
                if (!search) setOpen(false);
              }}
              autoFocus
              disabled={disabled}
              {...props}
            />
          ) : (
            <button
              type="button"
              id={selectId}
              className={`${classes.selectButton} ${sizeClass} ${error ? classes.inputError : ""} ${disabled ? classes.disabled : ""}`}
              onClick={() => {
                if (!disabled) {
                  setOpen(!open);
                  if (searchable) {
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }
                }
              }}
              onKeyDown={handleKeyDown}
              disabled={disabled}
            >
              <span className={`${classes.selectValue} ${!selectedOption ? classes.placeholder : ""}`}>
                {selectedOption?.label ?? placeholder ?? "Select..."}
              </span>
              <span className={classes.chevron}>{open ? "▲" : "▼"}</span>
            </button>
          )}
          {rightSection && open && <span className={classes.rightSection}>{rightSection}</span>}
        </div>

        {open && (
          <ul ref={listRef} className={classes.dropdown} role="listbox">
            {filteredOptions.length === 0 ? (
              <li className={classes.noResults}>No results</li>
            ) : (
              filteredOptions.map((opt, i) => {
                const isSelected = opt.value === value;
                const isHighlighted = i === highlighted;
                const optionContent = renderOption ? renderOption({ option: opt }) : opt.label;

                return (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={isSelected}
                    className={`${classes.option} ${isSelected ? classes.optionSelected : ""} ${isHighlighted ? classes.optionHighlighted : ""} ${opt.disabled ? classes.optionDisabled : ""}`}
                    onMouseEnter={() => !opt.disabled && setHighlighted(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (!opt.disabled) handleSelect(opt.value);
                    }}
                  >
                    {optionContent}
                  </li>
                );
              })
            )}
          </ul>
        )}

        {hint && !error && <span className={classes.hint}>{hint}</span>}
        {error && <span className={classes.error}>{error}</span>}
      </div>
    );
  },
);

SettingsSelect.displayName = "SettingsSelect";

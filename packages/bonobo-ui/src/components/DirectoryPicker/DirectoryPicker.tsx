/**
 * Reusable directory picker with filesystem autocomplete.
 *
 * Debounces input, queries GET /api/projects/list-dirs,
 * and renders a blocky dropdown of subdirectories.
 * Splits typed path into parent + partial basename for filtering.
 * Enter on a directory navigates into it (appends to path).
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { IconFolder, IconCornerLeftUp } from "@tabler/icons-react";
import classes from "./DirectoryPicker.module.css";

export interface DirectoryPickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Called on Escape key */
  onEscape?: () => void;
  /** Called on Enter when no dropdown option is highlighted */
  onSubmit?: () => void;
  autoFocus?: boolean;
  /** Host-provided directory listing callback. Resolves to the canonical parent path and its direct subdirectories. */
  onFetchDirectories: (parentPath: string) => Promise<{ path: string; dirs: string[] }>;
}

const DEBOUNCE_MS = 200;

/**
 * Split a typed path into the directory to query and a partial
 * basename to filter with.
 *
 *  "/home/ish"   → { queryPath: "/home",  filter: "ish" }
 *  "/home/"      → { queryPath: "/home",  filter: "" }
 *  "/home"       → { queryPath: "/",      filter: "home" }
 *  "/"           → { queryPath: "/",      filter: "" }
 */
function splitPath(raw: string): { queryPath: string; filter: string } {
  if (raw.endsWith("/")) {
    return { queryPath: raw.replace(/\/+$/, "") || "/", filter: "" };
  }
  const lastSlash = raw.lastIndexOf("/");
  if (lastSlash < 0) return { queryPath: "/", filter: raw };
  const parent = raw.slice(0, lastSlash) || "/";
  const partial = raw.slice(lastSlash + 1);
  return { queryPath: parent, filter: partial };
}

export function DirectoryPicker({
  value,
  onChange,
  placeholder = "/home/user/projects",
  onEscape,
  onSubmit,
  autoFocus,
  onFetchDirectories,
}: DirectoryPickerProps) {
  const [allDirs, setAllDirs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [resolvedParent, setResolvedParent] = useState("");

  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqIdRef = useRef(0);
  /** Track last queried parent to avoid redundant fetches */
  const lastQueryRef = useRef("");

  const { queryPath, filter } = useMemo(() => splitPath(value), [value]);

  // Client-side filter on the fetched dirs
  const dirs = useMemo(() => {
    if (!filter) return allDirs;
    const lower = filter.toLowerCase();
    return allDirs.filter((d) => d.toLowerCase().startsWith(lower));
  }, [allDirs, filter]);

  // Fetch directories for a parent path
  const fetchDirs = useCallback(async (parentPath: string) => {
    if (lastQueryRef.current === parentPath && allDirs.length > 0) {
      // Already have results for this parent — just open dropdown
      setOpen(true);
      setHighlighted(-1);
      return;
    }
    const id = ++reqIdRef.current;
    setLoading(true);
    try {
      const result = await onFetchDirectories(parentPath);
      if (id !== reqIdRef.current) return; // stale
      setAllDirs(result.dirs);
      setResolvedParent(result.path);
      lastQueryRef.current = result.path;
      setHighlighted(-1);
      setOpen(true);
    } catch {
      if (id !== reqIdRef.current) return;
      setAllDirs([]);
    } finally {
      if (id === reqIdRef.current) setLoading(false);
    }
  }, [allDirs.length, onFetchDirectories]);

  // Debounced fetch when the queryPath changes
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!value.trim()) {
      setAllDirs([]);
      setOpen(false);
      lastQueryRef.current = "";
      return;
    }
    timerRef.current = setTimeout(() => fetchDirs(queryPath), DEBOUNCE_MS);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [queryPath, value, fetchDirs]);

  // Re-open dropdown when filter changes (user typed more of the basename)
  useEffect(() => {
    if (value.trim() && allDirs.length > 0) {
      setOpen(true);
      setHighlighted(-1);
    }
  }, [filter, value, allDirs.length]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const el = e.target as Node;
      if (
        inputRef.current && !inputRef.current.contains(el) &&
        dropdownRef.current && !dropdownRef.current.contains(el)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const selectDir = useCallback(
    (dirName: string) => {
      const sep = resolvedParent.endsWith("/") ? "" : "/";
      const newPath = resolvedParent + sep + dirName + "/";
      onChange(newPath);
      // Fetch children of selected dir
      lastQueryRef.current = ""; // force re-fetch
      fetchDirs(newPath.replace(/\/+$/, "") || "/");
      inputRef.current?.focus();
    },
    [resolvedParent, onChange, fetchDirs],
  );

  const navigateUp = useCallback(() => {
    const parts = resolvedParent.replace(/\/+$/, "").split("/");
    if (parts.length <= 1) return;
    const parent = parts.slice(0, -1).join("/") || "/";
    onChange(parent.endsWith("/") ? parent : parent + "/");
    lastQueryRef.current = ""; // force re-fetch
    fetchDirs(parent);
    inputRef.current?.focus();
  }, [resolvedParent, onChange, fetchDirs]);

  // -1 = no highlight, 0 = parent row (if available), then dir entries
  const hasParent = resolvedParent !== "/" && resolvedParent !== "";
  const totalOptions = dirs.length + (hasParent ? 1 : 0);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (open) {
          setOpen(false);
        } else {
          onEscape?.();
        }
        return;
      }

      if (!open || totalOptions === 0) {
        if (e.key === "Enter") {
          e.preventDefault();
          onSubmit?.();
        }
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlighted((h) => (h + 1) % totalOptions);
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlighted((h) => (h - 1 + totalOptions) % totalOptions);
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        if (highlighted < 0) {
          onSubmit?.();
          return;
        }
        if (hasParent && highlighted === 0) {
          navigateUp();
        } else {
          const idx = hasParent ? highlighted - 1 : highlighted;
          if (idx >= 0 && idx < dirs.length) {
            selectDir(dirs[idx]);
          } else {
            onSubmit?.();
          }
        }
        return;
      }

      if (e.key === "Tab" && dirs.length > 0) {
        e.preventDefault();
        const idx = hasParent ? Math.max(0, highlighted - 1) : Math.max(0, highlighted);
        if (idx < dirs.length) {
          selectDir(dirs[idx]);
        }
      }
    },
    [open, totalOptions, highlighted, hasParent, dirs, navigateUp, selectDir, onEscape, onSubmit],
  );

  // Scroll highlighted option into view
  useEffect(() => {
    if (highlighted < 0 || !dropdownRef.current) return;
    const el = dropdownRef.current.children[highlighted] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  const showDropdown = open && (dirs.length > 0 || loading || (allDirs.length > 0 && dirs.length === 0)) && value.trim().length > 0;

  return (
    <div className={classes.wrapper}>
      <input
        ref={inputRef}
        className={classes.input}
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onFocus={() => { if (value.trim() && dirs.length > 0) setOpen(true); }}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
      />
      {showDropdown && (
        <div className={classes.dropdown} ref={dropdownRef}>
          {loading && allDirs.length === 0 ? (
            <div className={classes.status}>
              <span className={classes.spinner} />
              Loading...
            </div>
          ) : (
            <>
              {hasParent && (
                <div
                  className={classes.parentOption}
                  data-highlighted={highlighted === 0 || undefined}
                  onClick={navigateUp}
                  onMouseEnter={() => setHighlighted(0)}
                >
                  <span className={classes.optionIcon}>
                    <IconCornerLeftUp size={12} />
                  </span>
                  <span className={classes.optionLabel}>..</span>
                </div>
              )}
              {dirs.map((dir, i) => {
                const optIdx = hasParent ? i + 1 : i;
                return (
                  <div
                    key={dir}
                    className={classes.option}
                    data-highlighted={highlighted === optIdx || undefined}
                    onClick={() => selectDir(dir)}
                    onMouseEnter={() => setHighlighted(optIdx)}
                  >
                    <span className={classes.optionIcon}>
                      <IconFolder size={12} />
                    </span>
                    <span className={classes.optionLabel}>{dir}</span>
                  </div>
                );
              })}
              {dirs.length === 0 && !loading && (
                <div className={classes.status}>No matches</div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

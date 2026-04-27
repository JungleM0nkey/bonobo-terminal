import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  CollapsibleSection,
  Code,
  Divider,
  Scrollbar,
  SquareToggle,
  Text,
} from "@bonobo/ui";
import { IconCircuitDiode, IconScript } from "@tabler/icons-react";
import type { UnifiedSkill } from "./useSkillsPageState.js";
import classes from "./SkillDetailPanel.module.css";

interface Props {
  skill: UnifiedSkill | null;
  importing: string | null;
  onImport: (id: string) => void;
  onUnimport: (id: string) => void;
  onToggleEnabled: (id: string, enabled: boolean) => void;
  onToggleScripts: (id: string, allow: boolean) => void;
}

const ORIGIN_COLOR: Record<string, string> = {
  "personal": "teal",
  "bonobo-native": "violet",
  "plugin-cache": "gray",
};

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(ms?: number): string {
  if (!ms) return "never";
  return new Date(ms).toLocaleString();
}

function shortHash(h: string): string {
  if (!h) return "—";
  return h.length > 12 ? h.slice(0, 12) : h;
}

function renderFrontmatter(fm: Record<string, unknown>): React.ReactNode {
  const entries = Object.entries(fm).filter(([k]) => k !== "name" && k !== "description");
  if (entries.length === 0) {
    return <Text size="xs" c="dimmed">No additional frontmatter.</Text>;
  }
  return (
    <dl className={classes.fmList}>
      {entries.map(([k, v]) => (
        <div key={k} className={classes.fmRow}>
          <dt>{k}</dt>
          <dd>
            <Code>{typeof v === "string" ? v : JSON.stringify(v)}</Code>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SkillDetailPanel({
  skill,
  importing,
  onImport,
  onUnimport,
  onToggleEnabled,
  onToggleScripts,
}: Props) {
  const [fmOpen, setFmOpen] = useState(false);
  const [techOpen, setTechOpen] = useState(false);

  if (!skill) {
    return (
      <div className={classes.empty}>
        <span className={classes.emptyDot} />
        <span>select a skill to view details</span>
      </div>
    );
  }

  const isImported = skill.kind === "imported";
  const originColor = ORIGIN_COLOR[skill.data.origin] ?? "gray";

  return (
    <div className={classes.wrap}>
      <Scrollbar variant="thin" className={classes.scroll}>
        {/*
          key={id} forces React to remount the body whenever the user picks a
          different skill, which restarts the .body fadeIn animation. Without
          the key, fadeIn would only play on the very first mount.
        */}
        <div key={skill.data.id} className={classes.body}>
          {/* ── header ─────────────────────────────────── */}
          <div className={classes.header}>
            <div className={classes.headerTopline}>
              <Text className={classes.title}>{skill.data.name}</Text>
              {/*
                outline (not light) — `light` renders a pale-tinted background
                that reads as a bright pastel rectangle on the dark surface and
                breaks the terminal aesthetic.
              */}
              <Badge variant="outline" color={originColor} size="xs">{skill.data.origin}</Badge>
              {!isImported && (
                <Badge variant="outline" color="gray" size="xs">available</Badge>
              )}
            </div>
            <Code className={classes.path} title={skill.data.dir}>{skill.data.dir}</Code>
            {!isImported && skill.data.description && (
              <Text size="sm" c="dimmed" className={classes.description}>{skill.data.description}</Text>
            )}
          </div>

          {/* ── status alerts ──────────────────────────── */}
          {isImported && skill.data.broken && (
            <Alert color="red" variant="light" className={classes.alert}>
              Source directory is missing. The skill cannot run until it is re-imported from its original location.
            </Alert>
          )}
          {isImported && skill.data.pendingReview && (
            <Alert color="yellow" variant="light" className={classes.alert}>
              Bundle changed since import. Review the diff and re-import to accept the new content.
            </Alert>
          )}
          {!isImported && skill.data.hasBundledScripts && (
            <Alert color="yellow" variant="light" className={classes.alert}>
              This skill ships {skill.data.bundledFileCount} bundled script file{skill.data.bundledFileCount === 1 ? "" : "s"}. Review before granting execute trust.
            </Alert>
          )}

          {/* ── meta strip ─────────────────────────────── */}
          {isImported ? (
            <div className={classes.metaGrid}>
              <Meta label="Imported" value={formatDate(skill.data.importedAt)} />
              <Meta label="Last used" value={skill.data.lastUsedAt ? formatDate(skill.data.lastUsedAt) : "never"} />
              <Meta label="Status" value={skill.data.enabled ? "active" : "inactive"} />
            </div>
          ) : (
            <div className={classes.metaGrid}>
              <Meta label="Last modified" value={formatDate(skill.data.fileMtimeMs)} />
              <Meta label="Bundled scripts" value={String(skill.data.bundledFileCount)} />
              {skill.data.pluginNamespace && <Meta label="Plugin" value={skill.data.pluginNamespace} />}
            </div>
          )}

          <Divider className={classes.divider} />

          {/* ── toggles (imported only) ────────────────── */}
          {isImported && (
            <div className={classes.toggles}>
              <ToggleRow
                icon={<IconCircuitDiode size={14} stroke={1.5} />}
                label="Active"
                hint="Inject this skill into the system context when its triggers fire."
                checked={skill.data.enabled}
                disabled={Boolean(skill.data.broken)}
                onChange={(v) => onToggleEnabled(skill.data.id, v)}
              />
              <ToggleRow
                icon={<IconScript size={14} stroke={1.5} />}
                label="Allow bundled scripts"
                hint="Grant execute-trust to scripts shipped with this skill. Off by default."
                tone={skill.data.allowBundledScripts ? "warn" : "default"}
                checked={skill.data.allowBundledScripts}
                disabled={Boolean(skill.data.broken)}
                onChange={(v) => onToggleScripts(skill.data.id, v)}
              />
            </div>
          )}

          {/* ── frontmatter (available only — for now) ─── */}
          {!isImported && Object.keys(skill.data.frontmatter).length > 0 && (
            <CollapsibleSection
              opened={fmOpen}
              onToggle={() => setFmOpen((v) => !v)}
              icon={null}
              label="Frontmatter"
              className={classes.collapse}
            >
              {renderFrontmatter(skill.data.frontmatter)}
            </CollapsibleSection>
          )}

          {/* ── technical details (collapsed by default) ─ */}
          {isImported && (
            <CollapsibleSection
              opened={techOpen}
              onToggle={() => setTechOpen((v) => !v)}
              icon={null}
              label="Technical details"
              className={classes.collapse}
            >
              <dl className={classes.fmList}>
                <div className={classes.fmRow}>
                  <dt>Bundle hash</dt>
                  <dd><Code title={skill.data.bundleHash}>{shortHash(skill.data.bundleHash)}</Code></dd>
                </div>
                <div className={classes.fmRow}>
                  <dt>Embedding version</dt>
                  <dd><Code>v{skill.data.embeddingVersion}</Code></dd>
                </div>
                <div className={classes.fmRow}>
                  <dt>Imported</dt>
                  <dd><Code>{formatDateTime(skill.data.importedAt)}</Code></dd>
                </div>
                <div className={classes.fmRow}>
                  <dt>Last used</dt>
                  <dd><Code>{formatDateTime(skill.data.lastUsedAt)}</Code></dd>
                </div>
                {skill.data.pluginNamespace && (
                  <div className={classes.fmRow}>
                    <dt>Plugin namespace</dt>
                    <dd><Code>{skill.data.pluginNamespace}</Code></dd>
                  </div>
                )}
              </dl>
            </CollapsibleSection>
          )}
        </div>
      </Scrollbar>

      {/* ── sticky action row ─────────────────────────── */}
      <div className={classes.actions}>
        {isImported ? (
          <Button color="danger" variant="subtle" size="xs" onClick={() => onUnimport(skill.data.id)}>
            Unimport
          </Button>
        ) : (
          <Button
            size="xs"
            disabled={importing === skill.data.id}
            loading={importing === skill.data.id}
            onClick={() => onImport(skill.data.id)}
          >
            Import
          </Button>
        )}
      </div>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className={classes.meta}>
      <span className={classes.metaLabel}>{label}</span>
      <span className={classes.metaValue}>{value}</span>
    </div>
  );
}

interface ToggleRowProps {
  icon: React.ReactNode;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  tone?: "default" | "warn";
  onChange: (next: boolean) => void;
}

function ToggleRow({ icon, label, hint, checked, disabled, tone = "default", onChange }: ToggleRowProps) {
  // Click anywhere in the row (label, hint, icon area) to toggle. The
  // SquareToggle keeps native keyboard semantics; the wrapper just widens
  // the click target. Since SquareToggle has no built-in <label> linkage,
  // we still pass aria-label so AT users hear the control's name when
  // tabbing to it directly.
  const handleRowClick = (e: React.MouseEvent) => {
    if (disabled) return;
    // Don't double-fire when the user clicks the SquareToggle itself.
    const target = e.target as HTMLElement;
    if (target.closest('input[type="checkbox"]')) return;
    onChange(!checked);
  };
  return (
    <div
      className={classes.toggleRow}
      data-tone={tone}
      data-disabled={disabled || undefined}
      onClick={handleRowClick}
      role="presentation"
    >
      <span className={classes.toggleIcon} aria-hidden="true">{icon}</span>
      <div className={classes.toggleText}>
        <div className={classes.toggleLabel}>{label}</div>
        <div className={classes.toggleHint}>{hint}</div>
      </div>
      <SquareToggle
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
        disabled={disabled}
        aria-label={label}
      />
    </div>
  );
}

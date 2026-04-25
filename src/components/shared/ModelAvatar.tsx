import type { ModelPreset } from "@bonobo/ui";
import { AuthorAvatar, AvatarInitials } from "../../views/models/components/AuthorAvatar.js";

interface Props {
  /** Full preset — preferred. Resolves preset.avatarAuthor and label. */
  preset?: ModelPreset;
  /** Override or alternative when no full preset is available. */
  avatarAuthor?: string | null;
  /** Used for the initials fallback when avatarAuthor is missing. */
  presetLabel?: string;
  size?: number;
  className?: string;
}

/** Cross-app avatar for a model preset.
 *
 *  Resolution order:
 *    1. preset.avatarAuthor (or `avatarAuthor` prop) → real HF avatar via <AuthorAvatar>
 *    2. Deterministic initials badge keyed off preset.label / presetLabel
 */
export function ModelAvatar({
  preset,
  avatarAuthor,
  presetLabel,
  size = 20,
  className,
}: Props) {
  const author = preset?.avatarAuthor ?? avatarAuthor ?? null;
  const label = preset?.label ?? presetLabel ?? "";

  if (author) {
    return <AuthorAvatar author={author} size={size} className={className} />;
  }

  return <AvatarInitials seed={label} size={size} className={className} />;
}

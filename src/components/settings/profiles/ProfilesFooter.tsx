import { Select } from "@bonobo/ui";
import { IconAdjustments, IconDeviceFloppy } from "@tabler/icons-react";
import { useUIStore } from "../../../stores/uiStore.js";
import classes from "./ProfilesFooter.module.css";

export interface ProfilesFooterProps {
  activeProfileId: string | null;
  profiles: Array<{ id: string; name: string }>;
  onLoadProfile: (id: string) => void;
  onOpenModal: () => void;
  hasChanges: boolean;
}

export function ProfilesFooter({
  activeProfileId,
  profiles,
  onLoadProfile,
  onOpenModal,
  hasChanges,
}: ProfilesFooterProps) {
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  const llamaPort = useUIStore((s) => s.llamaPort);

  return (
    <div className={classes.footer}>
      <div className={classes.status} title={`llama-server: ${llamaStatus}${llamaPort ? ` on :${llamaPort}` : ""}`}>
        <span className={classes.statusPulse} data-status={llamaStatus} />
        <span className={classes.statusText}>{llamaStatus}</span>
        {llamaPort != null && (
          <span className={classes.statusPort}>:{llamaPort}</span>
        )}
      </div>

      <div className={classes.actions}>
        <Select
          size="xs"
          w={140}
          radius={0}
          data={profiles.length > 0
            ? profiles.map((p) => ({ value: p.id, label: p.name }))
            : ["No profiles"]
          }
          value={activeProfileId}
          onChange={(v) => v && onLoadProfile(v)}
          placeholder="No profile"
          disabled={profiles.length === 0}
          styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11 } }}
        />

        <button
          type="button"
          className={classes.saveBtn}
          onClick={onOpenModal}
          title={hasChanges ? "Save profile" : "No changes to save"}
          disabled={!hasChanges}
        >
          <IconDeviceFloppy size={14} />
        </button>

        <button type="button" className={classes.settingsBtn} onClick={onOpenModal} title="Manage profiles">
          <IconAdjustments size={14} />
        </button>
      </div>
    </div>
  );
}

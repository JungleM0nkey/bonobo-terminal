import { Menu, Button, Select } from "@bonobo/ui";
import { IconAdjustments, IconFolderOpen, IconDeviceFloppy } from "@tabler/icons-react";
import classes from "./ProfilesFooter.module.css";

export interface ProfilesFooterProps {
  activeProfileId: string | null;
  profiles: Array<{ id: string; name: string }>;
  onLoadProfile: (id: string) => void;
  onOpenModal: () => void;
}

export function ProfilesFooter({
  activeProfileId,
  profiles,
  onLoadProfile,
  onOpenModal,
}: ProfilesFooterProps) {
  return (
    <div className={classes.footer}>
      <div className={classes.currentRow}>
        <span className={classes.label}>Current:</span>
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
      </div>

      <Menu position="top">
        <Menu.Target>
          <Button size="compact-xs" variant="light" radius={0} leftSection={<IconFolderOpen size={12} />}>
            Load
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {profiles.length === 0 ? (
            <Menu.Item disabled>No profiles</Menu.Item>
          ) : (
            profiles.map((p) => (
              <Menu.Item
                key={p.id}
                onSelect={() => onLoadProfile(p.id)}
              >
                {p.name}
              </Menu.Item>
            ))
          )}
        </Menu.Dropdown>
      </Menu>

      <Button size="compact-xs" variant="light" radius={0} onClick={onOpenModal} leftSection={<IconDeviceFloppy size={12} />}>
        Save
      </Button>

      <button type="button" className={classes.settingsBtn} onClick={onOpenModal} title="Manage profiles">
        <IconAdjustments size={14} />
      </button>
    </div>
  );
}

import { useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Modal, Button, Text, ActionIcon, TextInput } from "@bonobo/ui";
import { IconStar, IconTrash, IconCopy, IconPencil, IconCheck, IconX, IconAdjustments } from "@tabler/icons-react";
import { formatDate } from "@bonobo/ui";
import classes from "./ProfilesModal.module.css";

export interface ProfileSummary {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProfilesModalProps {
  opened: boolean;
  onClose: () => void;
  profiles: ProfileSummary[];
  activeProfileId: string | null;
  defaultProfileId: string | null;
  onRestore: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onSetDefault: (id: string) => void;
  onCreate: (name: string) => void;
}

export function ProfilesModal({
  opened,
  onClose,
  profiles,
  activeProfileId,
  defaultProfileId,
  onRestore,
  onRename,
  onDuplicate,
  onDelete,
  onSetDefault,
  onCreate,
}: ProfilesModalProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [creatingName, setCreatingName] = useState("");

  const startRename = (id: string, currentName: string) => {
    setRenamingId(id);
    setRenameValue(currentName);
  };

  const commitRename = () => {
    if (renamingId && renameValue.trim()) {
      onRename(renamingId, renameValue.trim());
    }
    setRenamingId(null);
    setRenameValue("");
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameValue("");
  };

  const confirmDelete = (id: string) => {
    setDeletingId(id);
  };

  const commitDelete = () => {
    if (deletingId) {
      onDelete(deletingId);
    }
    setDeletingId(null);
  };

  const startCreate = () => {
    setCreating(true);
    setCreatingName("");
  };

  const commitCreate = () => {
    if (creatingName.trim()) {
      onCreate(creatingName.trim());
    }
    setCreating(false);
    setCreatingName("");
  };

  const cancelCreate = () => {
    setCreating(false);
    setCreatingName("");
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Text size="sm" fw={600} ff="var(--font-mono)">
          Config Profiles
        </Text>
      }
      size="md"
      radius={0}
      classNames={{ body: classes.modalBody }}
    >
      <div className={classes.content}>
        {profiles.length === 0 ? (
          <div className={classes.empty}>
            <IconAdjustments size={28} color="var(--bonobo-color-dimmed)" />
            <Text size="xs" c="dimmed">
              No profiles yet
            </Text>
          </div>
        ) : (
          <div className={classes.profileList}>
            {profiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              const isDefault = profile.id === defaultProfileId;
              const isRenaming = profile.id === renamingId;
              const isDeleting = profile.id === deletingId;

              return (
                <div
                  key={profile.id}
                  className={classes.profileRow}
                  data-active={isActive || undefined}
                >
                  <div className={classes.profileInfo}>
                    <div className={classes.profileNameRow}>
                      {isDefault && (
                        <IconStar
                          size={10}
                          className={classes.defaultStar}
                          title="Default profile"
                        />
                      )}
                      {isRenaming ? (
                        <div className={classes.renameInput}>
                          <TextInput
                            size="xs"
                            value={renameValue}
                            onChange={(e: ChangeEvent<HTMLInputElement>) => setRenameValue(e.currentTarget.value)}
                            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                              if (e.key === "Enter") commitRename();
                              if (e.key === "Escape") cancelRename();
                            }}
                            styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11, borderRadius: 0 } }}
                            autoFocus
                          />
                          <ActionIcon
                            size="xs"
                            variant="subtle"
                            color="teal"
                            onClick={commitRename}
                          >
                            <IconCheck size={10} />
                          </ActionIcon>
                          <ActionIcon
                            size="xs"
                            variant="subtle"
                            color="gray"
                            onClick={cancelRename}
                          >
                            <IconX size={10} />
                          </ActionIcon>
                        </div>
                      ) : (
                        <>
                          <span className={classes.profileName}>{profile.name}</span>
                          {isDefault && (
                            <span className={classes.defaultBadge}>(Default)</span>
                          )}
                          {isActive && (
                            <span className={classes.activeBadge}>Active</span>
                          )}
                        </>
                      )}
                    </div>
                    {profile.description && (
                      <span className={classes.profileDesc}>{profile.description}</span>
                    )}
                    <span className={classes.profileDate}>
                      Created {formatDate(profile.createdAt)}
                    </span>
                  </div>

                  <div className={classes.profileActions}>
                    {isDeleting ? (
                      <>
                        <Button
                          size="compact-xs"
                          variant="filled"
                          color="red"
                          radius={0}
                          onClick={commitDelete}
                        >
                          Confirm
                        </Button>
                        <Button
                          size="compact-xs"
                          variant="light"
                          radius={0}
                          onClick={() => setDeletingId(null)}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="compact-xs"
                          variant="light"
                          radius={0}
                          onClick={() => onRestore(profile.id)}
                        >
                          Restore
                        </Button>
                        <ActionIcon
                          size="xs"
                          variant="subtle"
                          color="gray"
                          onClick={() => startRename(profile.id, profile.name)}
                          title="Rename"
                        >
                          <IconPencil size={12} />
                        </ActionIcon>
                        <ActionIcon
                          size="xs"
                          variant="subtle"
                          color="gray"
                          onClick={() => onDuplicate(profile.id)}
                          title="Duplicate"
                        >
                          <IconCopy size={12} />
                        </ActionIcon>
                        {!isDefault && (
                          <ActionIcon
                            size="xs"
                            variant="subtle"
                            color="gray"
                            onClick={() => onSetDefault(profile.id)}
                            title="Set as default"
                          >
                            <IconStar size={12} />
                          </ActionIcon>
                        )}
                        <ActionIcon
                          size="xs"
                          variant="subtle"
                          color="red"
                          onClick={() => confirmDelete(profile.id)}
                          title="Delete"
                        >
                          <IconTrash size={12} />
                        </ActionIcon>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className={classes.footer}>
          {creating ? (
            <div className={classes.createForm}>
              <TextInput
                size="xs"
                placeholder="Profile name"
                value={creatingName}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setCreatingName(e.currentTarget.value)}
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                  if (e.key === "Enter" && creatingName.trim()) commitCreate();
                  if (e.key === "Escape") cancelCreate();
                }}
                styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 11, borderRadius: 0 } }}
                autoFocus
              />
              <ActionIcon size="xs" variant="subtle" color="teal" onClick={commitCreate}>
                <IconCheck size={12} />
              </ActionIcon>
              <ActionIcon size="xs" variant="subtle" color="gray" onClick={cancelCreate}>
                <IconX size={12} />
              </ActionIcon>
            </div>
          ) : (
            <Button
              size="compact-sm"
              variant="light"
              radius={0}
              onClick={startCreate}
            >
              New profile
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

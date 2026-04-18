import { Button } from "@bonobo/ui";
import { Loader, Tooltip } from "@bonobo/ui";
import {
  IconCheck,
  IconDownload,
  IconRefresh,
  IconArrowBack,
} from "@tabler/icons-react";
import { useUpdateState } from "./useUpdateState";
import { formatBytes } from "@bonobo/ui";
import { BuildList } from "./update/BuildList";
import { ConfirmPanel } from "./update/ConfirmPanel";
import { InstallProgress } from "./update/InstallProgress";
import { VersionDetails } from "./update/VersionDetails";
import { VersionTable } from "./update/VersionTable";
import classes from "./UpdatePanel.module.css";

/* ── Constants ────────────────────────────────────────────────── */

const FRIENDLY_PHASE_COMPLETE = "Update installed \u2014 server restarted";

/* ── Component ────────────────────────────────────────────────── */

export function UpdatePanel() {
  const {
    info,
    meta,
    checkResult,
    phase,
    installError,
    downloadProgress,
    feedbackMsg,
    rollingBack,
    detailsOpen,
    builds,
    buildsOpen,
    switching,
    deleting,
    current,
    previous,
    latest,
    updateAvailable,
    isInstalling,
    canCancel,
    repoUrl,
    setPhase,
    setDetailsOpen,
    setBuildsOpen,
    handleCheck,
    handleInstall,
    handleCancel,
    handleRollback,
    handleSwitch,
    handleDelete,
  } = useUpdateState();

  /* ── Loading state ── */
  if (phase === "loading") {
    return (
      <div className={classes.loadingContainer}>
        <Loader size="sm" />
      </div>
    );
  }

  return (
    <div className={classes.root}>
      {/* ── Version comparison table ── */}
      <VersionTable
        current={current}
        latest={latest}
        info={info}
        meta={meta}
        updateAvailable={updateAvailable}
        repoUrl={repoUrl}
      />

      {/* ── Status badges ── */}
      {!isInstalling && phase !== "confirm" && (
        <>
          {checkResult && !updateAvailable && phase === "idle" && !feedbackMsg && (
            <div className={classes.upToDate}>
              <IconCheck size={12} />
              <span>Up to date</span>
            </div>
          )}

          {updateAvailable && phase === "idle" && latest && !feedbackMsg && (
            <div className={classes.updateAvailable}>
              <div>
                <span>Update available{checkResult?.asset ? ` (${formatBytes(checkResult.asset.size)})` : ""}</span>
                {checkResult?.asset?.name && (
                  <div className={classes.assetName}>{checkResult.asset.name}</div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Confirmation panel ── */}
      {phase === "confirm" && checkResult?.latest && (
        <ConfirmPanel
          checkResult={checkResult}
          info={info}
          onCancel={() => setPhase("idle")}
          onInstall={handleInstall}
        />
      )}

      {/* ── Progress ── */}
      {isInstalling && (
        <InstallProgress
          phase={phase}
          downloadProgress={downloadProgress}
          canCancel={canCancel}
          onCancel={handleCancel}
        />
      )}

      {/* ── Feedback messages ── */}
      {feedbackMsg && phase !== "confirm" && !isInstalling && (
        <div className={classes.feedbackMsg}>
          <IconCheck size={12} />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {phase === "complete" && !feedbackMsg && (
        <div className={classes.feedbackMsg}>
          <IconCheck size={12} />
          <span>{FRIENDLY_PHASE_COMPLETE}</span>
        </div>
      )}

      {installError && (
        <div className={classes.errorText}>{installError}</div>
      )}

      {/* ── Controls (normal state) ── */}
      {!isInstalling && phase !== "confirm" && (
        <div className={classes.controls}>
          <Button
            className={classes.controlBtn}
            size="compact-xs"
            variant="light"
            leftSection={<IconRefresh size={12} />}
            onClick={handleCheck}
          >
            Check
          </Button>

          {updateAvailable && phase === "idle" && (
            <Button
              className={classes.controlBtn}
              size="compact-xs"
              variant="light"
              color="teal"
              leftSection={<IconDownload size={12} />}
              onClick={() => setPhase("confirm")}
            >
              Install
            </Button>
          )}

          {previous && (
            <Tooltip label={`Roll back to b${previous.build}`}>
              <Button
                className={classes.controlBtn}
                size="compact-xs"
                variant="light"
                color="orange"
                leftSection={<IconArrowBack size={12} />}
                onClick={handleRollback}
                loading={rollingBack}
              >
                Rollback
              </Button>
            </Tooltip>
          )}
        </div>
      )}

      {/* ── Installed builds (collapsible) ── */}
      <BuildList
        builds={builds}
        buildsOpen={buildsOpen}
        switching={switching}
        deleting={deleting}
        onToggle={() => setBuildsOpen((o) => !o)}
        onSwitch={handleSwitch}
        onDelete={handleDelete}
      />

      {/* ── Details (collapsible) ── */}
      <VersionDetails
        current={current}
        previous={previous}
        latest={latest}
        info={info}
        repoUrl={repoUrl}
        detailsOpen={detailsOpen}
        onToggle={() => setDetailsOpen((o) => !o)}
      />
    </div>
  );
}

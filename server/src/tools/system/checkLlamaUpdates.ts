import { registerTool } from "../../services/tools/toolExecutor.js";
import { ikLlamaUpdater } from "../../services/llama/ikLlamaUpdater.js";
import { getErrorMessage } from "../../utils/errorMessage.js";

registerTool("check_llama_updates", async () => {
  try {
    const result = await ikLlamaUpdater.checkForUpdates();

    if (!result.latest) {
      return "Could not check for updates (GitHub API unreachable or rate limited).";
    }

    const currentStr = result.current
      ? `Current: build ${result.current.build} (${result.current.commit}), installed ${result.current.installedAt.split("T")[0]}`
      : "Current: no managed binary installed";

    const latestStr = `Latest:  build ${result.latest.build} (${result.latest.commit})`;

    if (result.available) {
      const assetNote = result.asset
        ? `\nAsset: ${result.asset.name} (${(result.asset.size / 1e6).toFixed(0)} MB)`
        : "";
      return `${currentStr}\n${latestStr}${assetNote}\n\nUpdate available. The user can update from Settings or ask you to trigger it.`;
    }

    return `${currentStr}\n${latestStr}\n\nAlready up to date.`;
  } catch (err) {
    return `Error checking for updates: ${getErrorMessage(err)}`;
  }
});

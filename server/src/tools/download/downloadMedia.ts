import { registerTool } from "../../services/tools/toolExecutor.js";
import { detectSite, type DetectedSite } from "./siteDetect.js";
import { dispatchYoutube, type YoutubeDispatchOptions } from "./youtubeDispatch.js";
import { dispatchDeviantart, type DeviantartDispatchOptions } from "./deviantartDispatch.js";
import { str } from "../../utils/toolArgs.js";

registerTool("download_media", async (args, context) => {
  const url = str(args, "url").trim();
  if (!url) return "Error: url is required.";

  const siteOverride = typeof args.site === "string" ? (args.site as string) : undefined;
  const detected = detectSite(url);
  const site: DetectedSite | null =
    siteOverride === "youtube" || siteOverride === "deviantart"
      ? siteOverride
      : detected;

  if (!site) {
    return (
      `Error: URL is not from a supported site. Supported: youtube, deviantart. ` +
      `Override with site="youtube" or site="deviantart" if using a proxied frontend.`
    );
  }

  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const userOptions =
    args.options && typeof args.options === "object" && !Array.isArray(args.options)
      ? (args.options as Record<string, unknown>)
      : {};
  const mergedOptions = limit !== undefined ? { ...userOptions, limit } : { ...userOptions };

  const ctx = {
    convId: context.convId,
    cwd: context.cwd,
    onProgress: context.onProgress,
    signal: context.signal,
  };

  if (site === "youtube") {
    return dispatchYoutube(url, mergedOptions as YoutubeDispatchOptions, ctx);
  }
  return dispatchDeviantart(url, mergedOptions as DeviantartDispatchOptions, ctx);
});

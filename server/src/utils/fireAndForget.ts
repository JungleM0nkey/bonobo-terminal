import { createLogger } from "./logger.js";
import { getErrorMessage } from "./errorMessage.js";

const log = createLogger("fire-forget");

/**
 * Run a promise in the background, logging any rejection at debug level.
 * Use instead of `.catch(() => {})` to avoid silently swallowing errors.
 */
export function fireAndForget(p: Promise<unknown>, label: string): void {
  p.catch((err) => log.debug(`${label}: ${getErrorMessage(err)}`));
}

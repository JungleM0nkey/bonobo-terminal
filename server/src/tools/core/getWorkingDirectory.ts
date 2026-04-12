import { registerTool } from "../../services/tools/toolExecutor.js";

registerTool(
  "get_working_directory",
  async (_args, context) => {
    return context.cwd;
  }
);

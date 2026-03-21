// Import all tool implementations to register them with the tool executor.
// Each file calls registerTool() as a side effect on import.
import "./execCommand.js";
import "./batchCommands.js";
import "./readTerminal.js";
import "./readFile.js";
import "./writeFile.js";
import "./getWorkingDirectory.js";
// Phase 2: Code search tools
import "./searchCode.js";
import "./findFiles.js";
import "./searchCodeStructural.js";
import "./listSymbols.js";
// Phase 3B: Memory tools
import "./saveMemory.js";
import "./searchMemory.js";
import "./searchWebIndex.js";
import "./searchToolResults.js";
// Phase 3A: Web, browser & MCP tools
import "./webScrape.js";
import "./webSearch.js";
import "./webCrawl.js";
import "./browseWeb.js";
import "./discoverTools.js";
import "./internetSearch.js";
// Phase 4: Download tool
import "./downloadFile.js";
// Phase 3C: SSH tools
import "./sshConnect.js";
import "./sshRun.js";
import "./sshReadFile.js";
import "./sshWriteFile.js";
import "./sshTunnel.js";
import "./sshListConnections.js";
import "./sshDisconnect.js";
// Phase 5: System info tool
import "./systemInfo.js";
// Phase 6: LLM binary update tool
import "./checkLlamaUpdates.js";
// Phase 7: Video generation tool
import "./generateVideo.js";
// Phase 8: Knowledge base tool
import "./searchKnowledge.js";

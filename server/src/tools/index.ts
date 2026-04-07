// Import all tool implementations to register them with the tool executor.
// Each file calls registerTool() as a side effect on import.
import "./execCommand.js";
import "./execScript.js";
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
import "./connectMcpServer.js";
// Phase 4: Download tool
import "./downloadFile.js";
// Phase 4B: YouTube download tool (MeTube → yt-dlp fallback)
import "./downloadYoutube.js";
// Phase 4C: DeviantArt download tool (gallery-dl)
import "./downloadDeviantart.js";
// Phase 3C: SSH tools
import "./sshConnect.js";
import "./sshRun.js";
import "./sshReadFile.js";
import "./sshWriteFile.js";
import "./sshTunnel.js";
import "./sshListConnections.js";
import "./sshDisconnect.js";
import "./sshScript.js";
// Phase 5: System info tool
import "./systemInfo.js";
// Phase 6: LLM binary update tool
import "./checkLlamaUpdates.js";
// Phase 7: Video generation tool
import "./generateVideo.js";
// Phase 8: Knowledge base tool
import "./searchKnowledge.js";
// Phase 9: Network diagram tool
import "./generateNetworkDiagram.js";
// Phase 10: Sandboxed code execution
import "./runCode.js";
// Phase 11: Meta-tools (find_tool, call_tool)
import "./findTool.js";
import "./callTool.js";
// Phase 12: Sub-agent tools (vision delegation, research delegation, diagram generation)
import "./analyzeImage.js";
import "./delegateResearch.js";
import "./generateDiagram.js";

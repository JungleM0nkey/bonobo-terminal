// Import all tool implementations to register them with the tool executor.
// Each file calls registerTool() as a side effect on import.

// Core: shell, file I/O, sandboxed execution
import "./core/execCommand.js";
import "./core/execScript.js";
import "./core/readTerminal.js";
import "./core/readFile.js";
import "./core/writeFile.js";
import "./core/writeFiles.js";
import "./core/runCode.js";

// Meta: scratchpad / discovery
import "./meta/updateProgress.js";

// Code search: grep, find, structural, symbols
import "./codeSearch/searchCode.js";
import "./codeSearch/findFiles.js";
import "./codeSearch/searchCodeStructural.js";
import "./codeSearch/listSymbols.js";

// Memory: save/search memory, knowledge, tool results
import "./memory/saveMemory.js";
import "./memory/searchMemory.js";
import "./memory/searchToolResults.js";
import "./memory/searchKnowledge.js";

// Web: scrape, crawl, browse, search
import "./web/webScrape.js";
import "./web/webSearch.js";
import "./web/webCrawl.js";
import "./web/browseWeb.js";
import "./web/internetSearch.js";
import "./web/searchWebIndex.js";

// Download: generic file + media (YouTube, DeviantArt)
import "./download/downloadFile.js";
import "./download/downloadMedia.js";

// SSH: remote operations
import "./ssh/sshConnect.js";
import "./ssh/sshRun.js";
import "./ssh/sshReadFile.js";
import "./ssh/sshWriteFile.js";
import "./ssh/sshTunnel.js";
import "./ssh/sshListConnections.js";
import "./ssh/sshDisconnect.js";
import "./ssh/sshScript.js";

// System: diagnostics, LLM updates
import "./system/systemInfo.js";
import "./system/checkLlamaUpdates.js";

// Video: generation + ComfyUI workflows
import "./video/generateVideo.js";

// Diagram: network
import "./diagram/generateNetworkDiagram.js";

// Projects: script + file + metadata management
import "./projects/addScriptToProject.js";
import "./projects/getProjectInfo.js";
import "./projects/updateProject.js";
import "./projects/setProjectCwd.js";
import "./projects/renameProjectScript.js";
import "./projects/updateProjectScript.js";
import "./projects/deleteProjectScript.js";
import "./projects/addFileToProject.js";
import "./projects/moveProjectFile.js";
import "./projects/untrackProjectFile.js";
import "./projects/deleteProjectFile.js";
import "./projects/syncProjectFiles.js";

// MCP: tool discovery + server connection
import "./mcp/discoverTools.js";
import "./mcp/connectMcpServer.js";

// Meta-tools: find_tool, call_tool, exec_tool_chain
import "./meta/findTool.js";
import "./meta/callTool.js";
import "./meta/execToolChain.js";

// Sub-agent delegation: vision, research
import "./agents/analyzeImage.js";
import "./agents/delegateResearch.js";

// Models: install pipeline + raw helpers
import "./models/installModelForHardware.js";
import "./models/pickOptimalQuant.js";
import "./models/autoTunePreset.js";
import "./models/swapActiveModel.js";
import "./models/resolveModelQuery.js";

/**
 * OSC 133 Shell Integration Parser
 *
 * Parses OSC 133 escape sequences from terminal output to extract
 * structured command blocks (command, output, exit code, timing).
 *
 * OSC 133 sequence types:
 *   \e]133;A\a  — Start of prompt (prompt begins)
 *   \e]133;B\a  — End of prompt (user input begins)
 *   \e]133;C\a  — Start of command output
 *   \e]133;D;N\a — End of command output (N = exit code)
 *
 * Note: Requires real PTY with shell integration hooks injected
 * via --rcfile. Will return empty results with pipe-based PTY.
 */

export interface CommandBlock {
  command: string;
  output: string;
  exitCode: number | null;
  startedAt: Date;
  duration: number; // ms
}

// OSC 133 markers
const OSC133_A = "\x1b]133;A\x07"; // Prompt start
const OSC133_B = "\x1b]133;B\x07"; // Prompt end (input starts)
const OSC133_C = "\x1b]133;C\x07"; // Command output starts
const OSC133_D_RE = /\x1b\]133;D;?(\d*)\x07/; // Command output ends

// Also support ST (\x1b\\) as terminator
const OSC133_A_ST = "\x1b]133;A\x1b\\";
const OSC133_B_ST = "\x1b]133;B\x1b\\";
const OSC133_C_ST = "\x1b]133;C\x1b\\";
const OSC133_D_ST_RE = /\x1b\]133;D;?(\d*)\x1b\\/;

enum ParseState {
  Idle, // Waiting for prompt start
  InPrompt, // Between A and B (prompt is shown)
  InInput, // Between B and C (user is typing)
  InOutput, // Between C and D (command output)
}

export class OSC133Parser {
  private state = ParseState.Idle;
  private commandBlocks: CommandBlock[] = [];
  private maxBlocks = 100;
  private currentCommand = "";
  private currentOutput = "";
  private commandStartTime = Date.now();

  /**
   * Feed raw terminal output through the parser.
   * Returns any newly completed command blocks.
   */
  feed(data: string): CommandBlock[] {
    const completed: CommandBlock[] = [];
    let remaining = data;

    while (remaining.length > 0) {
      switch (this.state) {
        case ParseState.Idle:
        case ParseState.InPrompt: {
          // Look for prompt start (A) then prompt end (B)
          const aIdx = this.findMarker(remaining, OSC133_A, OSC133_A_ST);
          if (aIdx !== -1) {
            remaining = remaining.slice(
              aIdx + (remaining.startsWith(OSC133_A_ST, aIdx) ? OSC133_A_ST.length : OSC133_A.length)
            );
            this.state = ParseState.InPrompt;
          }

          const bIdx = this.findMarker(remaining, OSC133_B, OSC133_B_ST);
          if (bIdx !== -1) {
            remaining = remaining.slice(
              bIdx + (remaining.startsWith(OSC133_B_ST, bIdx) ? OSC133_B_ST.length : OSC133_B.length)
            );
            this.state = ParseState.InInput;
            this.currentCommand = "";
            continue;
          }

          // No markers found — skip all (prompt text is irrelevant, state persists for next feed)
          if (aIdx === -1 && bIdx === -1) {
            remaining = "";
          }
          break;
        }

        case ParseState.InInput: {
          // Between B and C — accumulate command text
          const cIdx = this.findMarker(remaining, OSC133_C, OSC133_C_ST);
          if (cIdx !== -1) {
            this.currentCommand += remaining.slice(0, cIdx).trim();
            remaining = remaining.slice(
              cIdx + (remaining.startsWith(OSC133_C_ST, cIdx) ? OSC133_C_ST.length : OSC133_C.length)
            );
            this.state = ParseState.InOutput;
            this.currentOutput = "";
            this.commandStartTime = Date.now();
          } else {
            this.currentCommand += remaining;
            remaining = "";
          }
          break;
        }

        case ParseState.InOutput: {
          // Between C and D — accumulate output
          const dMatch =
            remaining.match(OSC133_D_RE) ??
            remaining.match(OSC133_D_ST_RE);
          if (dMatch && dMatch.index !== undefined) {
            this.currentOutput += remaining.slice(0, dMatch.index);
            const exitCode = dMatch[1] ? parseInt(dMatch[1]) : null;
            remaining = remaining.slice(dMatch.index + dMatch[0].length);

            const block: CommandBlock = {
              command: this.currentCommand.trim(),
              output: this.currentOutput.trim(),
              exitCode,
              startedAt: new Date(this.commandStartTime),
              duration: Date.now() - this.commandStartTime,
            };

            if (block.command) {
              this.commandBlocks.push(block);
              if (this.commandBlocks.length > this.maxBlocks) {
                this.commandBlocks.shift();
              }
              completed.push(block);
            }

            this.state = ParseState.Idle;
          } else {
            this.currentOutput += remaining;
            remaining = "";
          }
          break;
        }
      }
    }

    return completed;
  }

  /**
   * Get the last N command blocks.
   */
  getCommandBlocks(lastN: number): CommandBlock[] {
    return this.commandBlocks.slice(-lastN);
  }

  /**
   * Check if OSC 133 integration is active (have we received any markers).
   */
  get isActive(): boolean {
    return this.commandBlocks.length > 0 || this.state !== ParseState.Idle;
  }

  private findMarker(text: string, marker1: string, marker2: string): number {
    const idx1 = text.indexOf(marker1);
    const idx2 = text.indexOf(marker2);
    if (idx1 === -1) return idx2;
    if (idx2 === -1) return idx1;
    return Math.min(idx1, idx2);
  }
}

/**
 * Bash shell integration script for OSC 133.
 * This should be written to a temp file and passed via --rcfile.
 */
export const BASH_OSC133_RCFILE = [
  "# OSC 133 shell integration for Bonobo Terminal",
  "__ta_osc133_prompt() {",
  "  local exit_code=$?",
  "  printf '\\e]133;D;%d\\a' \"$exit_code\"",
  "  printf '\\e]133;A\\a'",
  "}",
  "__ta_osc133_preexec() {",
  "  printf '\\e]133;C\\a'",
  "}",
  "PROMPT_COMMAND='__ta_osc133_prompt'",
  "PS1=\"\\[\\e]133;B\\a\\]\\$ \"",
  "trap '__ta_osc133_preexec' DEBUG",
].join("\n");

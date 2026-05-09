# Bonobo terminal shell integration — bash
# Sourced by ptyManager-spawned bash via --rcfile. Emits OSC 633 sequences
# around every user-typed command so the block store builds typed
# `TerminalBlock`s.
#
# Idempotent: a second sourcing is a no-op.

[[ -n "$__BONOBO_SHELL_INTEGRATION_LOADED" ]] && return
__BONOBO_SHELL_INTEGRATION_LOADED=1

# Source the user's real ~/.bashrc first so PS1, aliases, etc. are loaded
# before we install our hooks. The integration must be the LAST thing.
if [[ -f "$HOME/.bashrc" ]] && [[ "$BASH_ENV" != "$HOME/.bashrc" ]]; then
  source "$HOME/.bashrc"
fi

__bonobo_osc() { printf '\e]633;%s\a' "$1"; }

__bonobo_url_encode() {
  local s="$1"
  local out=""
  local i ch hex
  for ((i = 0; i < ${#s}; i++)); do
    ch="${s:i:1}"
    case "$ch" in
      [a-zA-Z0-9._~-]) out+="$ch" ;;
      *)
        printf -v hex '%%%02X' "'${ch}"
        out+="$hex"
        ;;
    esac
  done
  printf '%s' "$out"
}

__bonobo_preexec() {
  __bonobo_osc "E;$(__bonobo_url_encode "$1")"
  __bonobo_osc "C"
}

__bonobo_precmd() {
  local ec=$?
  __bonobo_osc "D;${ec}"
  __bonobo_osc "P;Cwd=$(__bonobo_url_encode "$PWD")"
  __bonobo_osc "A"
  return $ec
}

trap '__bonobo_preexec "$BASH_COMMAND"' DEBUG
PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }__bonobo_precmd"

__bonobo_osc "A"

# Bonobo terminal shell integration — zsh
# Sourced from .zshrc in the same directory after the user's real ~/.zshrc.

[[ -n "$__BONOBO_SHELL_INTEGRATION_LOADED" ]] && return
__BONOBO_SHELL_INTEGRATION_LOADED=1

__bonobo_osc() { printf '\e]633;%s\a' "$1"; }

__bonobo_url_encode() {
  local s="$1"
  local out=""
  local i ch hex
  for ((i = 1; i <= ${#s}; i++)); do
    ch="${s[i]}"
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

autoload -Uz add-zsh-hook
add-zsh-hook preexec __bonobo_preexec
add-zsh-hook precmd __bonobo_precmd

__bonobo_osc "A"

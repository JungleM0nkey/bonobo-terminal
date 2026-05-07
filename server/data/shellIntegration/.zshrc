# Bonobo terminal shell integration — zsh entry point.
# ptyManager points ZDOTDIR here. We source the user's real ~/.zshrc first
# (whose location we stashed in BONOBO_USER_ZDOTDIR), then load the OSC 633
# hooks. This ordering ensures user customizations don't override our hooks.

if [[ -n "$BONOBO_USER_ZDOTDIR" ]]; then
  if [[ -f "$BONOBO_USER_ZDOTDIR/.zshrc" ]]; then
    source "$BONOBO_USER_ZDOTDIR/.zshrc"
  fi
fi

# Load the hooks from the same directory as this file.
source "${0:A:h}/shell-integration.zsh"

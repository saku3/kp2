#!/bin/sh
# The shell of the tests, without anyone's own settings. It has to know bracketed paste, which Insert
# uses; the bash of macOS (3.2) does not.
export PS1='$ '
if [ "$(uname)" = Darwin ]; then
  exec /bin/zsh -f -i
fi
exec /bin/bash --noprofile --norc -i

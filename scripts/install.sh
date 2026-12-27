#!/bin/sh
set -eu

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BUN="${BUN:-$(command -v bun || true)}"
if [ -z "$BUN" ]; then
  echo "bun is required (https://bun.sh). Set BUN=/path/to/bun to override." >&2
  exit 1
fi

BIN_DIR="$HOME/.local/bin"
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/zl" <<EOF
#!/bin/sh
exec "$BUN" "$REPO_DIR/cli/src/main.ts" "\$@"
EOF
chmod +x "$BIN_DIR/zl"

mkdir -p "$HOME/.config/zed"
if [ -f "$HOME/.config/zed/tasks.json" ]; then
  cp "$HOME/.config/zed/tasks.json" "$HOME/.config/zed/tasks.json.bak.$(date +%s)"
fi
cp "$REPO_DIR/zed/tasks.json" "$HOME/.config/zed/tasks.json"

echo "Installed zl -> $BIN_DIR/zl"
echo "Installed Zed tasks -> ~/.config/zed/tasks.json (existing file backed up)"
echo "Next: in Zed run 'zed: install dev extension' and select: $REPO_DIR/extension"
echo "Optional: add the keybindings from README.md to ~/.config/zed/keymap.json"

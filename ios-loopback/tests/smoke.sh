#!/bin/sh
# Smoke check for MinisSkills PR readiness (runs anywhere, no device required).
set -eu
SKILL_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

echo "[1/5] Checking SKILL.md frontmatter and line limit..."
LINES="$(wc -l < "$SKILL_DIR/SKILL.md" | tr -d ' ')"
[ "$LINES" -lt 500 ] || { echo "FAIL: SKILL.md has $LINES lines (limit 500)" >&2; exit 1; }
head -n 1 "$SKILL_DIR/SKILL.md" | grep -Fxq -- "---" || { echo "FAIL: SKILL.md missing YAML frontmatter" >&2; exit 1; }
grep -Eq '^name:[[:space:]]*ios-loopback$' "$SKILL_DIR/SKILL.md" || { echo "FAIL: frontmatter name mismatch" >&2; exit 1; }
grep -Eq '^description:' "$SKILL_DIR/SKILL.md" || { echo "FAIL: frontmatter description missing" >&2; exit 1; }

echo "[2/5] Checking shell script syntax..."
sh -n "$SKILL_DIR/scripts/setup.sh"
sh -n "$SKILL_DIR/scripts/reconnect.sh"
sh -n "$SKILL_DIR/tests/smoke.sh"

echo "[3/5] Validating evals/evals.json schema..."
python3 - "$SKILL_DIR/evals/evals.json" << 'PY'
import json, sys
with open(sys.argv[1]) as f:
    d = json.load(f)
assert d.get("skill_name") == "ios-loopback"
assert isinstance(d.get("evals"), list) and len(d["evals"]) >= 2
for e in d["evals"]:
    for k in ("id", "prompt", "expected_output", "assertions"):
        assert k in e, f"missing {k}"
print(f"      evals.json OK ({len(d['evals'])} cases)")
PY

echo "[4/5] Verifying no prebuilt binaries or secrets are bundled..."
if find "$SKILL_DIR" -type f -size +100k | grep -q .; then
  echo "FAIL: found file >100KB in pure-text PR skill:" >&2
  find "$SKILL_DIR" -type f -size +100k >&2
  exit 1
fi
if grep -rnE '00008150-|BEGIN PRIVATE KEY|SignOs 连接助手|Yao iPhone' "$SKILL_DIR/SKILL.md" "$SKILL_DIR/scripts" "$SKILL_DIR/references" "$SKILL_DIR/evals"; then
  echo "FAIL: found personal device identifier, shortcut, or secret material" >&2
  exit 1
fi

echo "[5/5] Checking required reference files and signed shortcut asset..."
for f in references/LOOPBACK_SETUP.md references/COMMANDS.md references/PROVENANCE.md "assets/Loopback Reconnect.shortcut"; do
  [ -f "$SKILL_DIR/$f" ] || { echo "FAIL: missing $f" >&2; exit 1; }
done
MAGIC="$(head -c 4 "$SKILL_DIR/assets/Loopback Reconnect.shortcut")"
[ "$MAGIC" = "AEA1" ] || { echo "FAIL: bundled shortcut is not Apple AEA1 signed (magic=$MAGIC)" >&2; exit 1; }

echo "PASS: ios-loopback skill passes all MinisSkills PR smoke checks."

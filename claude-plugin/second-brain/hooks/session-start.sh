#!/usr/bin/env bash
# Injects 2nd Brain context (pinned + this project's memories) at the start of every session.
# stdout of a SessionStart hook is added to Claude's context.
set -u
dir="${CLAUDE_PROJECT_DIR:-$PWD}"
root="$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null || echo "$dir")"
project="$(basename "$root")"

if [ -z "${SECOND_BRAIN_URL:-}" ] || [ -z "${SECOND_BRAIN_TOKEN:-}" ]; then
  echo "2nd Brain plugin is installed but SECOND_BRAIN_URL / SECOND_BRAIN_TOKEN are not set, so memory is unavailable. Tell the user to create a Claude Code connection in the 2nd Brain app (Settings) and export both variables in their shell profile."
  exit 0
fi

ctx="$(curl -fsS --max-time 6 -G "${SECOND_BRAIN_URL%/}/context" \
  -H "Authorization: Bearer ${SECOND_BRAIN_TOKEN}" \
  --data-urlencode "project=${project}" --data-urlencode "limit=15" 2>/dev/null)" || ctx=""

cat <<MSG
# 2nd Brain is connected (project name: "${project}")
You share a long-term memory with the user and their other Claudes via the \`second-brain\` MCP tools.
- Before non-trivial work, search it (search_memories / list_memories with project "${project}") for relevant decisions, preferences and gotchas.
- Save proactively with \`remember\` (project "${project}" for project-specific knowledge, no project for general knowledge) whenever you learn something worth keeping: decisions + why, root causes of bugs and their fixes, architecture facts, useful commands, user preferences, research findings, follow-ups. Update existing memories instead of duplicating. Never save secrets.
- Before the session ends or context is compacted, make sure the important findings from this session are saved.
MSG
if [ -n "$ctx" ]; then
  printf '\n%s\n' "$ctx"
else
  echo "(Could not reach the 2nd Brain right now; the MCP tools may still work.)"
fi

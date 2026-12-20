---
name: second-brain
description: Use the user's 2nd Brain (shared long-term memory across all their Claudes and their Mac/iPhone/iPad apps). Use at the start of any non-trivial task to recall prior decisions, preferences and project knowledge, and whenever you discover something worth keeping (a decision and its rationale, a bug's root cause and fix, an architecture fact, a useful command, a user preference, research findings, a todo) to save it, without being asked. Also use when the user says "remember", "save this", "note that", "what do we know about", or refers to past work.
---

# 2nd Brain

The user keeps one long-term memory shared by them (in the 2nd Brain apps) and every Claude they use. It is exposed through the `second-brain` MCP tools:

| Tool | Use it to |
|---|---|
| `search_memories` | keyword search (filters: project, kind, tag) |
| `list_memories` | recent memories, e.g. everything for a project |
| `get_memory` | read one memory in full |
| `remember` | save a new memory |
| `update_memory` | edit, or `append: true` to grow a running log |
| `get_attachment` | open an image or file attached to a memory |
| `attach_file` | attach a small file (base64 or text) to a memory |
| `delete_memory` | delete (only when asked, or after merging a duplicate) |
| `brain_overview` | see projects, kinds, tags, pinned items |

## This replaces built-in memory
The 2nd Brain is the user's only memory system. Don't write `MEMORY.md` or `~/.claude/projects/*/memory/` files, and don't rely on any app's built-in memory: anything you would have saved there goes to `remember` instead (preferences about how to work → kind `insight`, tag `preference`; facts about the user → kind `fact`, tag `about-user`). The user sees and edits these in the 2nd Brain apps, so write them for a person to read too.

## Recall first
Before planning non-trivial work, run one or two targeted `search_memories` calls (and `list_memories` with the project name) so earlier decisions, conventions and gotchas shape what you do. Mention briefly when a memory changed your approach.

## Save as you go, unprompted
Save the moment you learn something a future session would want:
- **decision**: what was chosen, the alternatives, and why
- **fact**: how something in the project or the user's world works
- **insight**: a root cause, a gotcha, a lesson learned
- **snippet**: a command or code pattern that worked
- **reference / link**: docs, URLs, where things live
- **person**: who someone is and how they relate to the work
- **todo**: follow-ups the user mentions

Good memories are self-contained: a specific title ("Appwrite owner check uses row $permissions", not "Note"), markdown content with enough context to make sense in six months, `project` set to the repository folder name for project knowledge (omit it for general knowledge), and 2–5 lowercase tags. If `remember` reports a similar existing memory, merge into it with `update_memory` instead of keeping duplicates.

At natural checkpoints (feature finished, bug fixed, before the conversation ends or is compacted) take a moment to save the session's important findings.

## Never save
Passwords, API keys, tokens, private keys, or other secrets. Note *where* a secret lives instead. Don't save trivia that the code or git history already records.

# Recorded CLI skills answers

Captured on 2 December 2026 from an engine build:
`0.0.1 r375 (commit 1dcd3778bd7d, source 249895a72be34f15)`.
Each JSON fixture wraps the exact arguments, exit code, stdout and stderr. The files
inside stdout are the engine's words and paths, preserved without branding or editing.
All commands ran in a fresh temporary directory, never in a person's game.

The command sequence is recorded in each fixture's `args`:

- `list-new`, `ports-new`, `search`, `page-refused`: an empty directory.
- `add`, `add-again`, `list-same`: add `frost-core`, repeat, then list.
- `list-newer`: replace that skill's SKILL.md and its saved manifest entry with
  `old engine text`. This simulates the old bytes the engine's own discovery test uses.
- `update`: add `frost-core` again. Update uses `add`; there is no CLI `update` verb.
- `list-edited`, `remove-kept`: write `my own words` to that SKILL.md, list, remove.
- `port-add`, `port-remove`: add and remove the named port skill, with `--port`.
- `here`, `list-here`: write an empty game.toml and run `skills --here`, then list.
  This covers the game's root record, whose file names already include `.claude/skills/`.
- `remove`: in another empty directory, add `frost-core`, then remove it.
- `add-kept`: add `frost-core`, write `my own words` to its SKILL.md, then add again.
- `old-refused`: the pinned r336 binary, in an empty directory, refusing discovery.

The CLI list is a **complete array**, not a content page. The first list is 4,537
bytes and the list with game-root paths is 5,009 bytes. `--page 2` is refused (recorded).
The supplied docs explain that the 4 KB paging contract belongs to `skills.get`
(`name, page, pages, file, text`), and the bounded search belongs to `skills.search`.
This popup neither previews nor downloads skill text, so it consumes the complete
CLI lists and delegates all installation to the engine. No invented page envelope
or 4 KB truncation is applied. `search` also records `next:` on stderr only.

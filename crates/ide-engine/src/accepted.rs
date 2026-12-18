//! The lines an Accept writes into a run's project file, told apart from whatever else changed
//! there: the checksum, its checkpoints and the scripts' work.

/// `kept` (the kept copy of a run's project file) with only the lines an Accept writes there
/// taken from `now`: the `replay = …` line and the `checkpoints = [ … ]` and `work = [ … ]`
/// blocks. Whatever else differs stays as it is in each. None when `kept` has no replay line
/// for them to go with.
pub fn accepted_lines(kept: &str, now: &str) -> Option<String> {
    let (old, new): (Vec<&str>, Vec<&str>) =
        (kept.split_inclusive('\n').collect(), now.split_inclusive('\n').collect());
    let (old_replay, new_replay) = (replay_line(&old)?, replay_line(&new)?);
    let (old_points, new_points) = (block(&old, "checkpoints"), block(&new, "checkpoints"));
    // The scripts' work, which r375 writes after the checkpoints with its own comment over it.
    let (old_work, new_work) = (said_block(&old, "work"), said_block(&new, "work"));
    let written = |block: &Option<std::ops::Range<usize>>| block.clone().map(|b| &new[b]).unwrap_or_default();
    let mut out: Vec<&str> = Vec::with_capacity(new.len());
    let mut at = 0;
    while at < old.len() {
        if at == old_replay {
            out.push(new[new_replay]);
            at += 1;
            // Blocks the kept copy lacks go after the replay line.
            if old_points.is_none() {
                out.extend_from_slice(written(&new_points));
            }
        } else if let Some(points) = old_points.as_ref().filter(|points| points.start == at) {
            out.extend_from_slice(written(&new_points));
            at = points.end;
        } else if let Some(work) = old_work.as_ref().filter(|work| work.start == at) {
            out.extend_from_slice(written(&new_work));
            at = work.end;
        } else {
            out.push(old[at]);
            at += 1;
        }
        // Work the kept copy lacks: where the engine writes it, after the checkpoints, else the replay.
        let after = old_points.as_ref().map_or(old_replay + 1, |points| points.end);
        if old_work.is_none() && at == after {
            out.extend_from_slice(written(&new_work));
        }
    }
    Some(out.concat())
}

fn key_line(line: &str, key: &str) -> bool {
    line.strip_prefix(key).is_some_and(|rest| rest.trim_start().starts_with('='))
}

fn replay_line(lines: &[&str]) -> Option<usize> {
    lines.iter().position(|line| key_line(line, "replay"))
}

/// The lines of `KEY = [ … ]`, to the one its brackets close on.
fn block(lines: &[&str], key: &str) -> Option<std::ops::Range<usize>> {
    let start = lines.iter().position(|line| key_line(line, key))?;
    let mut depth = 0i32;
    for (at, line) in lines.iter().enumerate().skip(start) {
        let text = if at == start { line.split_once('=').map_or(*line, |(_, rest)| rest) } else { line };
        depth += text.matches('[').count() as i32 - text.matches(']').count() as i32;
        if depth <= 0 {
            return Some(start..at + 1);
        }
    }
    None
}

/// [`block`] with the comment right over it.
fn said_block(lines: &[&str], key: &str) -> Option<std::ops::Range<usize>> {
    let found = block(lines, key)?;
    let over = lines[..found.start].iter().rev().take_while(|line| line.starts_with('#')).count();
    Some(found.start - over..found.end)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As r375 writes a run on Accept: its work after the checkpoints, with the comment over it.
    #[test]
    fn an_accept_takes_the_work_it_wrote_and_nothing_of_anothers_change() {
        let kept = "title = \"A\"\nreplay = { steps = 2 }\ncheckpoints = [\n    [1, \"a\"],\n]\nsounds = []\n";
        let wrote = "# The scripts' work\nwork = [\n    [1, 7], [2, 9],\n]\n";
        let now = format!(
            "title = \"B\"\nreplay = {{ steps = 3 }}\ncheckpoints = [\n    [1, \"b\"],\n]\n{wrote}sounds = []\n"
        );
        let first = accepted_lines(kept, &now).unwrap();
        assert_eq!(first, now.replace("title = \"B\"", "title = \"A\""));
        // Accepted again: the new work stands in the old one's place, once.
        let again = now.replace("[2, 9]", "[2, 10]");
        assert_eq!(accepted_lines(&first, &again).unwrap(), first.replace("[2, 9]", "[2, 10]"));
        // A run with no checkpoints: after its replay.
        let bare = "replay = { steps = 2 }\nsounds = []\n";
        let now = format!("replay = {{ steps = 2 }}\n{wrote}sounds = []\n");
        assert_eq!(accepted_lines(bare, &now).unwrap(), now);
    }

    #[test]
    fn the_kept_copy_takes_only_the_replay_line_and_the_checkpoints_an_accept_writes() {
        let kept = "scene = \"a.toml\"\nreplay = { steps = 9, checksum = \"aa\" }\ncheckpoints = [\n    [4, \"a1\"],\n]\nshots = [3]\n";
        // Now: the accept's new lines, and an agent's own change to the scene and the shots.
        let now = "scene = \"b.toml\"\nreplay = { steps = 9, checksum = \"bb\" }\ncheckpoints = [\n    [4, \"b1\"], [8, \"b2\"],\n]\nshots = [3, 5]\n";
        assert_eq!(
            accepted_lines(kept, now).as_deref(),
            Some(
                "scene = \"a.toml\"\nreplay = { steps = 9, checksum = \"bb\" }\ncheckpoints = [\n    [4, \"b1\"], [8, \"b2\"],\n]\nshots = [3]\n"
            )
        );
        // Checkpoints the copy lacks go after its replay line; a copy with no replay line takes nothing.
        let bare = "scene = \"a.toml\"\nreplay = { steps = 9, checksum = \"aa\" }\n";
        assert_eq!(
            accepted_lines(bare, now).as_deref(),
            Some(
                "scene = \"a.toml\"\nreplay = { steps = 9, checksum = \"bb\" }\ncheckpoints = [\n    [4, \"b1\"], [8, \"b2\"],\n]\n"
            )
        );
        assert_eq!(accepted_lines("scene = \"a.toml\"\n", now), None);
        // A key that only begins the same is not the replay line.
        assert_eq!(accepted_lines("replays = 1\n", now), None);
    }
}

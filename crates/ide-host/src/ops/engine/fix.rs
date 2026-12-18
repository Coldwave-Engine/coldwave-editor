//! A game that did not open, and the one fix its problem has: one line of one file of the game,
//! where the engine's word is written (`from`), written as the word the game's folder or the
//! engine names (`to`). One step of the game's undo stack, which needs no running game: Undo
//! puts the line back byte for byte. The editor decides the words; this writes only that line.

use std::path::{Component, Path};

use ide_command::command;
use ide_core::{IdeError, IdeResult};

use super::files::{FILES, steps_of};
use super::kept_copy;
use crate::Host;

/// What a step of a fix is called in the undo stack's words.
pub const FIXED: &str = "fixed";

/// Writes `to` where `from` stands on line `line` (from 0) of `file` (relative to the game's
/// folder), as one step of the undo stack named `fixed`; returns the step. Refused, with no
/// file written, when the file leaves the game's folder, cannot be written, or the line does
/// not hold `from` exactly once.
#[command(trust = trusted)]
pub async fn engine_fix_line(
    host: &Host,
    window: &str,
    file: String,
    line: u32,
    from: String,
    to: String,
) -> IdeResult<u32> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        let path = inside(&root, &file)?;
        super::unwritable::check(&root, std::slice::from_ref(&file))?;
        let text = std::fs::read_to_string(&path).map_err(|e| IdeError::invalid(format!("{file}: {e}")))?;
        let fixed = fixed_text(&text, line as usize, &from, &to)
            .ok_or_else(|| IdeError::invalid(format!("{file}, line {}, does not hold \"{from}\" once.", line + 1)))?;
        let steps = steps_of(&kept);
        let step = ide_engine::steps::record(&root, &kept, &steps, FILES, std::slice::from_ref(&file))?;
        ide_engine::steps::name(&steps, step, FIXED)?;
        std::fs::write(&path, fixed).map_err(|e| IdeError::invalid(format!("{file}: {e}")))?;
        Ok(step)
    })
    .await
}

/// The file's path, when `file` is a plain path inside the game's folder.
fn inside(root: &Path, file: &str) -> IdeResult<std::path::PathBuf> {
    let relative = Path::new(file);
    let plain = relative.components().all(|part| matches!(part, Component::Normal(_)));
    if !plain || file.is_empty() {
        return Err(IdeError::invalid(format!("{file} is not a file of the game's folder.")));
    }
    Ok(root.join(relative))
}

/// The text with `from` written as `to` on line `line`, its line endings as they were; `None`
/// when that line does not hold `from` exactly once.
pub fn fixed_text(text: &str, line: usize, from: &str, to: &str) -> Option<String> {
    if from.is_empty() {
        return None;
    }
    let mut out = String::with_capacity(text.len() + to.len());
    let mut found = false;
    for (at, piece) in text.split_inclusive('\n').enumerate() {
        if at == line {
            if piece.matches(from).count() != 1 {
                return None;
            }
            out.push_str(&piece.replacen(from, to, 1));
            found = true;
        } else {
            out.push_str(piece);
        }
    }
    found.then_some(out)
}

ide_command::domain!(engine_fix: engine_fix_line);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::{engine_start, engine_trial_undo};
    use super::{engine_fix_line, fixed_text};

    /// A picture of 4 by 4, a PNG the engine reads.
    fn png() -> Vec<u8> {
        let crc = |kind: &[u8], data: &[u8]| {
            let mut c = 0xffff_ffffu32;
            for byte in kind.iter().chain(data) {
                c ^= u32::from(*byte);
                for _ in 0..8 {
                    c = if c & 1 == 1 { (c >> 1) ^ 0xedb8_8320 } else { c >> 1 };
                }
            }
            !c
        };
        let chunk = |kind: &[u8], data: &[u8]| {
            let mut out = (data.len() as u32).to_be_bytes().to_vec();
            out.extend_from_slice(kind);
            out.extend_from_slice(data);
            out.extend_from_slice(&crc(kind, data).to_be_bytes());
            out
        };
        // Four rows of four red pixels, stored (deflate's level 0), with zlib's head and sum.
        let raw: Vec<u8> = (0..4).flat_map(|_| std::iter::once(0u8).chain([255, 0, 0, 255].repeat(4))).collect();
        let mut zlib = vec![0x78, 0x01, 1];
        zlib.extend_from_slice(&(raw.len() as u16).to_le_bytes());
        zlib.extend_from_slice(&(!(raw.len() as u16)).to_le_bytes());
        zlib.extend_from_slice(&raw);
        let (mut a, mut b) = (1u32, 0u32);
        for byte in &raw {
            a = (a + u32::from(*byte)) % 65521;
            b = (b + a) % 65521;
        }
        zlib.extend_from_slice(&((b << 16) | a).to_be_bytes());
        let mut head = 4u32.to_be_bytes().to_vec();
        head.extend_from_slice(&4u32.to_be_bytes());
        head.extend_from_slice(&[8, 6, 0, 0, 0]);
        let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
        out.extend(chunk(b"IHDR", &head));
        out.extend(chunk(b"IDAT", &zlib));
        out.extend(chunk(b"IEND", &[]));
        out
    }

    /// Against the real engine (`FROST_BIN`, or a `frost` where the editor looks): a game that does
    /// not open for a word of one line (`demo.toml`'s line 3, as `broken` writes it) opens once
    /// that line is fixed, and Undo puts the line back to the byte, with no game running.
    async fn opens_after_its_one_line_is_fixed(broken: &str, from: &str, to: &str, code: &str) {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(std::path::PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\n\n[window]\nsize = [320, 180]\n").unwrap();
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::write(root.join("art/a.png"), png()).unwrap();
        let scene = format!("[player]\nTransform = {{ x = 10, y = 10 }}\n{broken}\n");
        std::fs::write(root.join("demo.toml"), &scene).unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        let refused = engine_start(&host, "main", Some(frost.clone())).await.unwrap_err();
        assert!(refused.message.contains(code), "{}", refused.message);

        let step = engine_fix_line(&host, "main", "demo.toml".into(), 2, from.into(), to.into()).await.unwrap();
        assert!(step > 0);
        let fixed = std::fs::read_to_string(root.join("demo.toml")).unwrap();
        assert_eq!(fixed, scene.replacen(from, to, 1));
        engine_start(&host, "main", Some(frost.clone())).await.unwrap();

        // Undo: the line as it was, byte for byte.
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!(undone.step, step);
        assert_eq!(std::fs::read_to_string(root.join("demo.toml")).unwrap(), scene);
        // A line that does not hold the word once is refused, and nothing is written.
        assert!(engine_fix_line(&host, "main", "demo.toml".into(), 0, from.into(), to.into()).await.is_err());
        assert!(engine_fix_line(&host, "main", "../demo.toml".into(), 2, from.into(), to.into()).await.is_err());
        assert_eq!(std::fs::read_to_string(root.join("demo.toml")).unwrap(), scene);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_picture_named_with_a_near_name_is_written_as_the_one_in_the_folder_and_the_game_opens() {
        opens_after_its_one_line_is_fixed("Sprite = { image = \"art/a.pgn\" }", "art/a.pgn", "art/a.png", "E0401")
            .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_part_that_is_not_declared_is_written_as_the_declared_one_and_the_game_opens() {
        opens_after_its_one_line_is_fixed("Sprit = { image = \"art/a.png\" }", "Sprit", "Sprite", "E0103").await;
    }

    #[test]
    fn writes_the_one_word_on_the_one_line_and_nothing_else() {
        let text = "[a]\nSprite = { image = \"art/a.pgn\" }\r\n[b]\n";
        assert_eq!(
            fixed_text(text, 1, "art/a.pgn", "art/a.png").as_deref(),
            Some("[a]\nSprite = { image = \"art/a.png\" }\r\n[b]\n")
        );
        // Not on that line, twice on it, or past the end: nothing.
        assert_eq!(fixed_text(text, 0, "art/a.pgn", "x"), None);
        assert_eq!(fixed_text("a a\n", 0, "a", "b"), None);
        assert_eq!(fixed_text(text, 9, "art/a.pgn", "x"), None);
    }
}

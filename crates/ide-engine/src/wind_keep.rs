//! How many keyframes of a played game the engine is asked to hold. Each is the whole game at a
//! step (several megabytes for a 3D game), taken every ten seconds of play: kept without end, a
//! long session grew the engine's process by one each ten seconds until the engine itself said
//! it was full. The editor keeps at most [`KEYS_KEPT`].
//!
//! Past that, the keyframe let go is the one whose going leaves the smallest stretch without
//! one, never the newest. So the kept ones stay spread over the whole game: every moment of it
//! can still be reached, by putting back the nearest keyframe before it (or the start) and
//! playing on, and the most ever played on is about twice the game's length over
//! [`KEYS_KEPT`]: for an hour of play, 9,600 steps (2 minutes 40 seconds of the game), where it
//! was 600 for the first five minutes.

/// The most keyframes kept: five minutes at one each ten seconds.
pub(crate) const KEYS_KEPT: usize = 30;

/// Lets every other keyframe go, counting back from the newest, which stays; returns those let go.
/// For an engine that says it holds no more.
pub(crate) fn thin<T>(keys: &mut Vec<T>) -> Vec<T> {
    let last = keys.len().saturating_sub(1);
    let (mut kept, mut gone) = (Vec::new(), Vec::new());
    for (i, key) in std::mem::take(keys).into_iter().enumerate() {
        if (last - i).is_multiple_of(2) { kept.push(key) } else { gone.push(key) }
    }
    *keys = kept;
    gone
}

/// Once `keys` (in the order of their steps) holds more than [`KEYS_KEPT`], lets go those whose
/// going leaves the smallest stretch from the one before (or the start) to the one after, never
/// the newest; returns those let go.
pub(crate) fn over<T>(keys: &mut Vec<T>, step: impl Fn(&T) -> u64) -> Vec<T> {
    let mut gone = Vec::new();
    while keys.len() > KEYS_KEPT {
        let left = |i: usize| step(&keys[i + 1]) - if i == 0 { 0 } else { step(&keys[i - 1]) };
        let Some(i) = (0..keys.len() - 1).min_by_key(|&i| left(i)) else { break };
        gone.push(keys.remove(i));
    }
    gone
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_other_keyframe_goes_and_the_newest_stays() {
        let mut keys = vec![600, 1200, 1800, 2400, 3000];
        assert_eq!(thin(&mut keys), vec![1200, 2400]);
        assert_eq!(keys, vec![600, 1800, 3000]);
    }

    #[test]
    fn a_game_played_for_an_hour_keeps_no_more_than_the_bound_spread_over_all_of_it() {
        let mut keys = Vec::new();
        let mut let_go = 0;
        // An hour at sixty steps a second: a keyframe each 600 steps.
        for step in (600..=216_000).step_by(600) {
            keys.push(step);
            let_go += over(&mut keys, |&s| s).len();
            assert!(keys.len() <= KEYS_KEPT);
            assert_eq!(keys.last(), Some(&step), "the keyframe just taken stays");
        }
        assert_eq!(keys.len() + let_go, 360);
        // No stretch of the hour, the first included, is longer than 9,600 steps without one.
        let longest = keys.iter().scan(0, |before, &s| Some(s - std::mem::replace(before, s))).max();
        assert_eq!(longest, Some(9_600));
    }

    #[test]
    fn five_minutes_of_play_keep_every_keyframe() {
        let mut keys: Vec<u64> = (1..=30).map(|n| n * 600).collect();
        assert!(over(&mut keys, |&s| s).is_empty());
        assert_eq!(keys.len(), 30);
    }
}

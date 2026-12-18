use ide_core::{IdeError, IdeResult};

pub(super) fn canonical_profile_id(value: &str) -> IdeResult<String> {
    let valid = value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) { byte == b'-' } else { byte.is_ascii_hexdigit() }
        })
        && value.bytes().any(|byte| byte != b'0' && byte != b'-');
    if !valid {
        return Err(IdeError::invalid("Invalid browser profile identifier"));
    }
    Ok(value.to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_ids_are_canonical_and_nonzero() {
        assert_eq!(
            canonical_profile_id("A3F3A708-5D58-4A0E-9A81-0E264D946F37").unwrap(),
            "a3f3a708-5d58-4a0e-9a81-0e264d946f37"
        );
        for invalid in [
            "",
            "00000000-0000-0000-0000-000000000000",
            "a3f3a7085d584a0e9a810e264d946f37",
            "a3f3a708-5d58-4a0e-9a81-0e264d946f3z",
            "{a3f3a708-5d58-4a0e-9a81-0e264d946f37}",
        ] {
            assert!(canonical_profile_id(invalid).is_err(), "{invalid}");
        }
    }
}

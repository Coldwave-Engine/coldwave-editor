use super::has_param;

#[test]
fn a_capture_can_name_a_step_when_its_params_list_it() {
    assert!(has_param(
        "frame.capture {width?: integer, step?: integer} -> {png: text} [read]",
        "frame.capture",
        "step"
    ));
}

#[test]
fn a_capture_without_the_param_cannot_name_a_step() {
    assert!(!has_param(
        "frame.capture {width?: integer} -> {step: integer} [read] A step picture.",
        "frame.capture",
        "step"
    ));
}

#[test]
fn an_absent_command_does_not_borrow_another_commands_params() {
    assert!(!has_param(
        "game.step {step: integer} -> {}\nframe.capture_many {step: integer} -> {}",
        "frame.capture",
        "step"
    ));
    assert!(!has_param("", "frame.capture", "step"));
}

#[test]
fn params_may_be_in_any_order_and_required_or_optional() {
    assert!(has_param(
        "  frame.capture {step: integer, height?: integer, width?: integer} -> {}",
        "frame.capture",
        "step"
    ));
    assert!(has_param(
        "frame.capture {width?: integer, step?: integer, height?: integer} -> {}",
        "frame.capture",
        "step"
    ));
}

#[test]
fn only_exact_top_level_param_names_count() {
    assert!(!has_param(
        "frame.capture {steps: integer, view?: {step: integer, width: integer}} -> {}",
        "frame.capture",
        "step"
    ));
    assert!(!has_param("frame.capture -> {step: integer}", "frame.capture", "step"));
    assert!(!has_param("frame.capture {step?: integer", "frame.capture", "step"));
    assert!(has_param("frame.capture {view?: {x: number, y: number}, step?: integer} -> {}", "frame.capture", "step"));
}

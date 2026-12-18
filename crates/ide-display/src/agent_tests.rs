use super::*;
use std::sync::{Barrier, atomic::AtomicUsize};
use std::thread;
use std::time::Duration;

fn identity() -> AgentIdentity {
    AgentIdentity {
        owner: "main".into(),
        project_session_id: "project-1".into(),
        session_id: "session-1".into(),
        provider_id: "app-window".into(),
        target_id: "7".into(),
    }
}
fn frame() -> AgentFrame {
    AgentFrame { control_epoch: 1, geometry_revision: 1, frame_sequence: 1, width: 400, height: 300 }
}
fn allowed() -> AgentGuard {
    Arc::new(|| Ok(()))
}
fn fixture() -> (Arc<AgentGate>, AgentSnapshot, Arc<Mutex<Vec<AgentEvent>>>) {
    let gate = AgentGate::new(identity(), allowed()).unwrap();
    gate.observe(frame()).unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let recorded = events.clone();
    let snapshot = gate
        .human_grant(
            frame(),
            3,
            Arc::new(move |event| {
                recorded.lock().unwrap().push(event);
                Ok(())
            }),
        )
        .unwrap();
    (gate, snapshot, events)
}
fn click() -> AgentAction {
    AgentAction::Click { x: 0.25, y: 0.5 }
}

#[test]
fn only_granted_exact_snapshot_can_dispatch_and_receipts_follow_actual_result() {
    let (gate, snapshot, events) = fixture();
    let effects = AtomicUsize::new(0);
    let receipt = gate
        .run(snapshot.clone(), click(), allowed(), |guard| {
            guard()?;
            effects.fetch_add(1, Ordering::SeqCst);
            Ok(())
        })
        .unwrap();
    assert_eq!(effects.load(Ordering::SeqCst), 1);
    assert_eq!(receipt.phase, AgentPhase::Completed);
    let events = events.lock().unwrap();
    assert_eq!(events.iter().map(|e| e.phase).collect::<Vec<_>>(), vec![AgentPhase::Pending, AgentPhase::Completed]);
    assert_eq!(events[0].action_id, events[1].action_id);
    assert_eq!((events[0].event_sequence, events[1].event_sequence), (1, 2));
    assert_eq!(events[0].snapshot, snapshot);
}
#[test]
fn no_lease_means_zero_effects_and_no_self_grant() {
    let gate = AgentGate::new(identity(), allowed()).unwrap();
    gate.observe(frame()).unwrap();
    assert_eq!(gate.snapshot(), Err(AgentError::Revoked));
    let snapshot = AgentSnapshot { identity: identity(), lease_id: 1, scope_epoch: 0, frame: frame() };
    assert_eq!(gate.run(snapshot, click(), allowed(), |_| panic!("must not run")), Err(AgentError::Revoked));
}
#[test]
fn every_owner_project_session_provider_target_epoch_and_frame_component_is_exact() {
    for field in 0..14 {
        let (gate, mut snapshot, events) = fixture();
        match field {
            0 => snapshot.identity.owner.push('x'),
            1 => snapshot.identity.project_session_id.push('x'),
            2 => snapshot.identity.session_id.push('x'),
            3 => snapshot.identity.provider_id.push('x'),
            4 => snapshot.identity.target_id.push('x'),
            5 => snapshot.scope_epoch += 1,
            6 => snapshot.lease_id += 1,
            7 => snapshot.frame.control_epoch += 1,
            8 => snapshot.frame.geometry_revision += 1,
            9 => snapshot.frame.frame_sequence += 1,
            10 => snapshot.frame.width += 1,
            11 => snapshot.frame.height += 1,
            12 => snapshot.frame.frame_sequence = 0,
            13 => snapshot.frame.control_epoch = 0,
            _ => unreachable!(),
        }
        assert!(gate.run(snapshot, click(), allowed(), |_| panic!("must not run")).is_err());
        assert!(events.lock().unwrap().is_empty());
    }
}
#[test]
fn a_frame_is_consumed_even_on_failed_native_attempt() {
    let (gate, snapshot, events) = fixture();
    assert_eq!(
        gate.run(snapshot.clone(), AgentAction::Text, allowed(), |guard| {
            guard()?;
            Err(AgentError::Native)
        }),
        Err(AgentError::Native)
    );
    assert_eq!(events.lock().unwrap().last().unwrap().phase, AgentPhase::Failed);
    assert_eq!(gate.run(snapshot, AgentAction::Text, allowed(), |_| panic!("replay")), Err(AgentError::Stale));
    gate.observe(AgentFrame { frame_sequence: 2, ..frame() }).unwrap();
    gate.run(gate.snapshot().unwrap(), AgentAction::Key, allowed(), |guard| guard()).unwrap();
}
#[test]
fn changed_geometry_does_not_relabel_queued_input() {
    let (gate, snapshot, events) = fixture();
    gate.observe(AgentFrame { frame_sequence: 2, geometry_revision: 2, width: 300, height: 400, ..frame() }).unwrap();
    assert_eq!(gate.run(snapshot, click(), allowed(), |_| panic!("stale")), Err(AgentError::Stale));
    assert!(events.lock().unwrap().is_empty());
}
#[test]
fn human_grants_need_new_real_control_epoch_after_revocation() {
    let (gate, old, _) = fixture();
    gate.revoke().unwrap();
    assert_eq!(gate.human_grant(frame(), 3, Arc::new(|_| Ok(()))), Err(AgentError::Stale));
    let next = AgentFrame { control_epoch: 2, ..frame() };
    gate.observe(next).unwrap();
    let new = gate.human_grant(next, 3, Arc::new(|_| Ok(()))).unwrap();
    assert_ne!(new.lease_id, old.lease_id);
    assert_eq!(gate.run(old, click(), allowed(), |_| panic!("old lease")), Err(AgentError::Stale));
}
#[test]
fn cancelled_or_untrusted_calls_never_emit_pending_or_touch_native() {
    let (gate, snapshot, events) = fixture();
    assert_eq!(
        gate.run(snapshot, click(), Arc::new(|| Err(AgentError::Cancelled)), |_| panic!("cancelled")),
        Err(AgentError::Cancelled)
    );
    assert!(events.lock().unwrap().is_empty());
    let trusted = Arc::new(AtomicBool::new(true));
    let t = trusted.clone();
    let gate = AgentGate::new(
        identity(),
        Arc::new(move || if t.load(Ordering::SeqCst) { Ok(()) } else { Err(AgentError::Revoked) }),
    )
    .unwrap();
    gate.observe(frame()).unwrap();
    let snapshot = gate.human_grant(frame(), 0, Arc::new(|_| Ok(()))).unwrap();
    trusted.store(false, Ordering::SeqCst);
    assert_eq!(gate.run(snapshot, click(), allowed(), |_| panic!("trust lost")), Err(AgentError::Revoked));
}
#[test]
fn cancellation_inside_native_preparation_prevents_effect() {
    let (gate, snapshot, events) = fixture();
    let cancelled = Arc::new(AtomicBool::new(false));
    let c = cancelled.clone();
    let result = gate.run(
        snapshot,
        click(),
        Arc::new(move || if c.load(Ordering::SeqCst) { Err(AgentError::Cancelled) } else { Ok(()) }),
        |guard| {
            cancelled.store(true, Ordering::SeqCst);
            guard()?;
            panic!("must not mutate")
        },
    );
    assert_eq!(result, Err(AgentError::Cancelled));
    assert_eq!(events.lock().unwrap().last().unwrap().phase, AgentPhase::Failed);
}
#[test]
fn sink_failure_revokes_before_native_dispatch() {
    let gate = AgentGate::new(identity(), allowed()).unwrap();
    gate.observe(frame()).unwrap();
    let snapshot = gate.human_grant(frame(), 0, Arc::new(|_| Err(AgentError::Transport))).unwrap();
    assert_eq!(gate.run(snapshot, click(), allowed(), |_| panic!("no owning view")), Err(AgentError::Transport));
    assert_eq!(gate.snapshot(), Err(AgentError::Revoked));
}
#[test]
fn takeover_between_pending_event_and_native_dispatch_is_checked_again() {
    let gate = AgentGate::new(identity(), allowed()).unwrap();
    gate.observe(frame()).unwrap();
    let weak = Arc::downgrade(&gate);
    let snapshot = gate
        .human_grant(
            frame(),
            0,
            Arc::new(move |_| {
                weak.upgrade().unwrap().revoke()?;
                Ok(())
            }),
        )
        .unwrap();
    assert_eq!(gate.run(snapshot, click(), allowed(), |_| panic!("revoked at pending")), Err(AgentError::Revoked));
}
#[test]
fn human_takeover_drains_running_agent_then_blocks_queued_agent_before_human_effect() {
    let (gate, snapshot, events) = fixture();
    let entered = Arc::new(Barrier::new(2));
    let release = Arc::new(Barrier::new(2));
    let worker = gate.clone();
    let observed = snapshot.clone();
    let e = entered.clone();
    let r = release.clone();
    let agent = thread::spawn(move || {
        worker.run(observed, click(), allowed(), |guard| {
            e.wait();
            r.wait();
            guard()?;
            panic!("effect after revoke")
        })
    });
    entered.wait();
    let worker = gate.clone();
    let observed = snapshot.clone();
    let queued = thread::spawn(move || worker.run(observed, click(), allowed(), |_| panic!("queued old agent")));
    let human_finished = Arc::new(AtomicBool::new(false));
    let done = human_finished.clone();
    let worker = gate.clone();
    let human = thread::spawn(move || {
        worker.human(|| {
            done.store(true, Ordering::SeqCst);
            Ok(())
        })
    });
    for _ in 0..1000 {
        if gate.snapshot().is_err() {
            break;
        }
        thread::sleep(Duration::from_millis(1));
    }
    assert!(gate.snapshot().is_err());
    assert!(!human_finished.load(Ordering::SeqCst));
    release.wait();
    assert!(agent.join().unwrap().is_err());
    assert!(queued.join().unwrap().is_err());
    human.join().unwrap().unwrap();
    assert!(human_finished.load(Ordering::SeqCst));
    assert!(events.lock().unwrap().iter().all(|e| e.phase != AgentPhase::Completed));
}
#[test]
fn native_failure_never_becomes_success_and_text_metadata_contains_no_payload() {
    let (gate, snapshot, events) = fixture();
    assert_eq!(gate.run(snapshot, AgentAction::Text, allowed(), |_| Err(AgentError::Native)), Err(AgentError::Native));
    let events = events.lock().unwrap();
    assert_eq!(events[0].action, AgentAction::Text);
    assert_eq!(events[1].phase, AgentPhase::Failed);
    assert!(!format!("{events:?}").contains("secret user text"));
}
#[test]
fn invalid_points_and_nonmonotonic_or_invalid_observations_are_rejected() {
    let (gate, snapshot, _) = fixture();
    for point in [(f64::NAN, 0.5), (-0.1, 0.5), (0.5, f64::INFINITY), (1.1, 0.5)] {
        assert_eq!(
            gate.run(snapshot.clone(), AgentAction::Click { x: point.0, y: point.1 }, allowed(), |_| panic!("invalid")),
            Err(AgentError::Invalid)
        );
    }
    for observed in [
        AgentFrame { width: 0, ..frame() },
        AgentFrame { height: 16385, ..frame() },
        AgentFrame { frame_sequence: 0, ..frame() },
    ] {
        assert_eq!(gate.observe(observed), Err(AgentError::Invalid));
    }
    assert_eq!(gate.observe(AgentFrame { width: 401, ..frame() }), Err(AgentError::Stale));
}

#[test]
fn admitted_input_survives_only_same_geometry_frame_advancement() {
    let gate = AgentGate::new(identity(), allowed()).unwrap();
    gate.observe(frame()).unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let recorded = events.clone();
    let weak = Arc::downgrade(&gate);
    let snapshot = gate
        .human_grant(
            frame(),
            3,
            Arc::new(move |event| {
                if event.phase == AgentPhase::Pending {
                    weak.upgrade().unwrap().observe(AgentFrame { frame_sequence: 2, ..frame() })?;
                }
                recorded.lock().unwrap().push(event);
                Ok(())
            }),
        )
        .unwrap();
    let effects = AtomicUsize::new(0);
    let receipt = gate
        .run(snapshot.clone(), click(), allowed(), |guard| {
            guard()?;
            gate.observe(AgentFrame { frame_sequence: 3, ..frame() })?;
            guard()?;
            effects.fetch_add(1, Ordering::SeqCst);
            gate.observe(AgentFrame { frame_sequence: 4, ..frame() })?;
            Ok(())
        })
        .unwrap();
    assert_eq!(effects.load(Ordering::SeqCst), 1);
    assert_eq!(receipt.snapshot, snapshot);
    assert_eq!(receipt.phase, AgentPhase::Completed);
    assert_eq!(events.lock().unwrap().last().unwrap().snapshot, snapshot);
    assert_eq!(gate.run(snapshot, click(), allowed(), |_| panic!("replay")), Err(AgentError::Stale));
}
#[test]
fn newer_same_geometry_frame_before_admission_still_rejects_old_snapshot() {
    let (gate, snapshot, events) = fixture();
    gate.observe(AgentFrame { frame_sequence: 2, ..frame() }).unwrap();
    assert_eq!(gate.run(snapshot, click(), allowed(), |_| panic!("stale admission")), Err(AgentError::Stale));
    assert!(events.lock().unwrap().is_empty());
    gate.run(gate.snapshot().unwrap(), click(), allowed(), |guard| guard()).unwrap();
}
#[test]
fn admitted_input_rejects_geometry_dimensions_and_epoch_changes() {
    for field in 0..4 {
        let (gate, snapshot, events) = fixture();
        let result = gate.run(snapshot, click(), allowed(), |guard| {
            let mut changed = AgentFrame { frame_sequence: 2, ..frame() };
            match field {
                0 => changed.geometry_revision += 1,
                1 => changed.width += 1,
                2 => changed.height += 1,
                3 => changed.control_epoch += 1,
                _ => unreachable!(),
            }
            gate.observe(changed)?;
            guard()?;
            panic!("changed authority or geometry must not dispatch")
        });
        assert!(result.is_err());
        assert!(events.lock().unwrap().iter().all(|event| event.phase != AgentPhase::Completed));
    }
}

//! A part put on a thing of the running game, or taken off it.
//!
//! An engine that lists `world.insert` and `world.remove` changes the living entity: it
//! keeps its id, and a script that kept it still holds it. An older one has no command that
//! changes which components a living entity has: what an entity is made of is said once,
//! when it is made. So the thing is taken out and made again under its name with what it
//! held, and the part more or less. It is the same thing to a person and to
//! `find("name")`; to the engine it is a new entity, with a new id, so a script that kept
//! the old one (in a `local` or in `state`) holds an entity that is gone, as does a tween
//! that was changing it. The editor says so where the person sees the part.
//!
//! Made again, the engine is asked first whether it takes such a thing at all, by making
//! its like with no name and taking that out again: a part it refuses (a `Joint` with
//! nothing to join) is its error, in its words, and the thing itself was never touched.

use crate::connection::Connection;
use crate::session::Session;
use crate::wind;
use ide_core::error::ErrorKind;
use ide_core::{IdeError, IdeResult};
use serde_json::{Value, json};

/// A part put on a thing, or taken off it, as the running game was shown it.
#[derive(Clone, Debug)]
pub struct PartStep {
    /// The thing, by its name.
    pub name: String,
    pub part: String,
    /// The part was put on; else it was taken off.
    pub added: bool,
    /// What the part holds when it is on: nothing set for one put on (every field at the
    /// engine's default), what it held for one taken off.
    pub fields: Value,
}

/// Whether the game was changed, and what came of it.
struct Remade {
    touched: bool,
    result: IdeResult<Value>,
}

/// Puts `part` holding `fields` on the thing named `name`, or takes it off (`None`): in
/// place when the engine can (`in_place`), else by making the thing again. Gives what the
/// part held before (`{}` for one it did not have).
fn edit_part(conn: &mut Connection, name: &str, part: &str, fields: Option<&Value>, in_place: bool) -> Remade {
    let mut touched = false;
    let mut run = || -> IdeResult<Value> {
        let listed = conn.call("world.entities", json!({}))?;
        let entity = listed["entities"]
            .as_array()
            .and_then(|all| all.iter().find(|e| e["name"].as_str() == Some(name)))
            .and_then(|e| e["id"].as_str())
            .ok_or_else(|| IdeError::not_found(format!("The game has no {name}")))?
            .to_owned();
        let mut parts = conn.call("world.get", json!({ "entity": entity }))?["components"].take();
        let held = parts
            .as_object_mut()
            .ok_or_else(|| IdeError::new(ErrorKind::Protocol, "The engine's reply lists no components".to_owned()))?;
        let before = match fields {
            Some(_) if held.contains_key(part) => {
                return Err(IdeError::invalid(format!("{name} already has {part}")));
            }
            Some(fields) => held.insert(part.to_owned(), fields.clone()),
            None => Some(held.remove(part).ok_or_else(|| IdeError::invalid(format!("{name} has no {part}")))?),
        };
        if in_place {
            match fields {
                Some(fields) => {
                    conn.call("world.insert", json!({ "entity": entity, "component": part, "fields": fields }))?
                }
                None => conn.call("world.remove", json!({ "entity": entity, "component": part }))?,
            };
            touched = true;
            return Ok(before.unwrap_or_else(|| json!({})));
        }
        // Its like first, with no name: what the engine refuses, it refuses here.
        let like = conn.call("world.spawn", json!({ "components": parts }))?;
        touched = true;
        conn.call("world.despawn", json!({ "entity": like["entity"] }))?;
        conn.call("world.despawn", json!({ "entity": entity }))?;
        conn.call("world.spawn", json!({ "name": name, "components": parts }))?;
        Ok(before.unwrap_or_else(|| json!({})))
    };
    let result = run();
    Remade { touched, result }
}

impl Session {
    /// One connection for the whole of it: a game that plays takes no step part way, when
    /// the thing is out of the world.
    fn remade(&self, name: &str, part: &str, fields: Option<&Value>) -> IdeResult<Value> {
        let in_place = self.parts_in_place();
        let mut conn = self.conn.lock();
        let Remade { touched, result } = edit_part(&mut conn, name, part, fields, in_place);
        // A change made to the running game by hand is in no tape: no keyframe from before it holds.
        if touched {
            wind::edited(&mut conn, &self.wind, None);
        }
        drop(conn);
        result.map_err(|e| self.explained(e))
    }

    /// Whether this engine puts a part on a living thing and takes one off, keeping its id.
    pub fn parts_in_place(&self) -> bool {
        self.has_command("world.insert") && self.has_command("world.remove")
    }

    /// Shows a part put on the thing named `name` (`add`: with every field at its default)
    /// or taken off it, in the running game, before its scene file has it. An error is the
    /// engine's refusal, and then nothing in the game has changed.
    pub fn show_part_edit(&self, name: &str, part: &str, add: bool) -> IdeResult<PartStep> {
        let nothing_set = json!({});
        let held = self.remade(name, part, add.then_some(&nothing_set))?;
        let fields = if add { nothing_set } else { held };
        Ok(PartStep { name: name.to_owned(), part: part.to_owned(), added: add, fields })
    }

    /// Puts the part of a step on its thing (`on`) or takes it off, as the thing now stands.
    pub fn move_part(&self, step: &PartStep, on: bool) -> IdeResult<()> {
        self.remade(&step.name, &step.part, on.then_some(&step.fields)).map(drop)
    }

    pub fn remember_part(&self, number: u32, step: PartStep) {
        self.parts.lock().insert(number, step);
    }

    /// The part step `number`, when this running game was shown it.
    pub(crate) fn part_step(&self, number: u32) -> Option<PartStep> {
        self.parts.lock().get(&number).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::path::Path;

    /// A world of one thing, `hero`, that takes every command the editor sends it and
    /// refuses a `Joint`, as the engine does a joint with nothing to join.
    fn served(mut log: impl FnMut(&str, &Value) + Send + 'static) -> Session {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (theirs, _) = listener.accept().unwrap();
            let mut out = theirs.try_clone().unwrap();
            let mut parts = json!({ "Transform": { "x": 4.0, "y": 2.0 }, "Rect": { "w": 8.0 } });
            let (mut id, mut made) = ("e1.0".to_owned(), 1);
            for line in BufReader::new(theirs).lines().map_while(Result::ok) {
                let request: Value = serde_json::from_str(&line).unwrap();
                let (method, params) = (request["method"].as_str().unwrap(), &request["params"]);
                log(method, params);
                let reply = match method {
                    "world.entities" => Ok(json!({ "entities": [{ "id": id, "name": "hero" }] })),
                    "world.get" => Ok(json!({ "entity": id, "components": parts })),
                    "world.spawn" if params["components"].get("Joint").is_some() => {
                        Err("E1111: the `Joint` of entity e9.0 is on an entity with no `Collider`")
                    }
                    "world.insert" if params["component"] == "Joint" => {
                        Err("E1111: the `Joint` of entity e9.0 is on an entity with no `Collider`")
                    }
                    "world.insert" => {
                        parts[params["component"].as_str().unwrap()] = params["fields"].clone();
                        Ok(json!({ "entity": id, "component": params["component"] }))
                    }
                    "world.remove" => {
                        parts.as_object_mut().unwrap().remove(params["component"].as_str().unwrap());
                        Ok(json!({ "entity": id, "component": params["component"] }))
                    }
                    "world.spawn" => {
                        made += 1;
                        let new = format!("e{made}.0");
                        if params["name"].is_string() {
                            parts = params["components"].clone();
                            id.clone_from(&new);
                        }
                        Ok(json!({ "entity": new, "name": params["name"] }))
                    }
                    _ => Ok(json!({})),
                };
                let reply = match reply {
                    Ok(result) => json!({ "jsonrpc": "2.0", "id": request["id"], "result": result }),
                    Err(message) => json!({
                        "jsonrpc": "2.0", "id": request["id"],
                        "error": { "code": 1, "message": message, "data": { "code": "E1111" } },
                    }),
                };
                writeln!(out, "{reply}").unwrap();
            }
        });
        let ours = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let conn = Connection::new(BufReader::new(ours.try_clone().unwrap()), ours);
        Session::over(conn, Path::new("game.toml"))
    }

    /// What the served engine was asked, a line a command.
    type Said = std::sync::Arc<parking_lot::Mutex<Vec<String>>>;

    fn calls() -> (Said, impl FnMut(&str, &Value) + Send + 'static) {
        let said = std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
        let log = said.clone();
        (said, move |method: &str, params: &Value| {
            let what = match method {
                "world.spawn" => {
                    let mut names: Vec<&str> =
                        params["components"].as_object().unwrap().keys().map(String::as_str).collect();
                    names.sort_unstable();
                    format!("spawn {} {}", params["name"].as_str().unwrap_or("-"), names.join("+"))
                }
                "world.despawn" => format!("despawn {}", params["entity"].as_str().unwrap()),
                "world.insert" | "world.remove" => {
                    format!(
                        "{} {} {}",
                        method,
                        params["entity"].as_str().unwrap(),
                        params["component"].as_str().unwrap()
                    )
                }
                other => other.to_owned(),
            };
            log.lock().push(what);
        })
    }

    #[test]
    fn a_thing_is_made_again_with_the_part_after_its_like_was_tried() {
        let (said, log) = calls();
        let session = served(log);
        let step = session.show_part_edit("hero", "Opacity", true).unwrap();
        assert_eq!((step.added, &step.fields), (true, &json!({})));
        let said: Vec<String> = said.lock().iter().filter(|call| call.contains("spawn")).cloned().collect();
        assert_eq!(
            said,
            ["spawn - Opacity+Rect+Transform", "despawn e2.0", "despawn e1.0", "spawn hero Opacity+Rect+Transform"]
        );
        // What it held is what it holds, and the part has nothing set: the engine's defaults.
        let now = session.components_of("e3.0").unwrap();
        assert_eq!(now, json!({ "Transform": { "x": 4.0, "y": 2.0 }, "Rect": { "w": 8.0 }, "Opacity": {} }));
    }

    #[test]
    fn a_part_the_engine_refuses_leaves_the_thing_untouched_and_says_why() {
        let (said, log) = calls();
        let session = served(log);
        let refused = session.show_part_edit("hero", "Joint", true).unwrap_err();
        assert!(refused.message.starts_with("E1111: the `Joint`"), "{}", refused.message);
        // A part it has is not put on twice, and one it lacks is not taken off.
        assert!(session.show_part_edit("hero", "Rect", true).is_err());
        assert!(session.show_part_edit("hero", "Opacity", false).is_err());
        assert!(session.show_part_edit("nobody", "Opacity", true).is_err());
        // Only its like was ever asked for: nothing was taken out, nothing made under its name.
        let said: Vec<String> = said.lock().iter().filter(|call| call.contains("spawn")).cloned().collect();
        assert_eq!(said, ["spawn - Joint+Rect+Transform"]);
    }

    #[test]
    fn a_part_taken_off_comes_back_with_what_it_held() {
        let (_, log) = calls();
        let session = served(log);
        let step = session.show_part_edit("hero", "Rect", false).unwrap();
        assert_eq!(step.fields, json!({ "w": 8.0 }));
        assert_eq!(session.components_of("-").unwrap(), json!({ "Transform": { "x": 4.0, "y": 2.0 } }));
        // Undone and done again, where the thing now stands.
        session.remember_part(7, step);
        assert!(session.move_thing_step(7, true));
        assert_eq!(session.components_of("-").unwrap()["Rect"], json!({ "w": 8.0 }));
        assert!(session.move_thing_step(7, false));
        assert!(session.components_of("-").unwrap().get("Rect").is_none());
        // A step this game was never shown is not moved in it.
        assert!(!session.move_thing_step(8, true));
    }

    #[test]
    fn an_engine_that_inserts_keeps_the_thing_and_its_id() {
        let (said, log) = calls();
        let session = served(log);
        session.listing("world.insert {entity: text}\nworld.remove {entity: text}\n");
        assert!(session.parts_in_place());
        let step = session.show_part_edit("hero", "Opacity", true).unwrap();
        assert_eq!((step.added, &step.fields), (true, &json!({})));
        let off = session.show_part_edit("hero", "Rect", false).unwrap();
        assert_eq!(off.fields, json!({ "w": 8.0 }));
        // Refused in the engine's words; nothing was made or taken out, ever.
        let refused = session.show_part_edit("hero", "Joint", true).unwrap_err();
        assert!(refused.message.starts_with("E1111: the `Joint`"), "{}", refused.message);
        let said: Vec<String> = said
            .lock()
            .iter()
            .filter(|call| ["insert", "remove", "spawn"].iter().any(|w| call.contains(w)))
            .cloned()
            .collect();
        assert_eq!(said, ["world.insert e1.0 Opacity", "world.remove e1.0 Rect", "world.insert e1.0 Joint"]);
        assert_eq!(
            session.components_of("e1.0").unwrap(),
            json!({ "Transform": { "x": 4.0, "y": 2.0 }, "Opacity": {} })
        );
    }
}

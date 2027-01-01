use serde_json::{json, Value};
use std::collections::HashMap;
use tokio::sync::mpsc::Sender;

pub type Tx = Sender<Value>;
struct Room {
    host: Tx,
    guest: Option<Tx>,
    live: bool,
}
#[derive(Default)]
pub struct Rooms(HashMap<String, Room>);

impl Rooms {
    // No socket I/O while holding the registry lock. Dropping a peer closes its outbound channel.
    pub fn enter(&mut self, m: &Value, tx: Tx, ice: &Value) -> Option<String> {
        match m["type"].as_str()? {
            "create" => {
                let id: String = rand::random::<[u8; 24]>()
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect();
                tx.try_send(json!({"type":"created","id":id,"iceServers":ice}))
                    .ok()?;
                self.0.insert(
                    id.clone(),
                    Room {
                        host: tx,
                        guest: None,
                        live: false,
                    },
                );
                Some(id)
            }
            "join" => {
                let id = m["id"].as_str()?;
                let name: String = m["name"].as_str()?.trim().chars().take(60).collect();
                let r = self.0.get_mut(id)?;
                if name.is_empty() || r.live || r.guest.is_some() {
                    return None;
                }
                tx.try_send(json!({"type":"waiting","iceServers":ice}))
                    .ok()?;
                r.host
                    .try_send(json!({"type":"request","name":name}))
                    .ok()?;
                r.guest = Some(tx);
                Some(id.to_owned())
            }
            _ => None,
        }
    }
    pub fn route(&mut self, id: &str, tx: &Tx, m: Value) -> Option<()> {
        let r = self.0.get_mut(id)?;
        let host = r.host.same_channel(tx);
        let kind = m["type"].as_str()?;
        if !host && !r.guest.as_ref()?.same_channel(tx) {
            return None;
        }
        if let Some(guest) = &r.guest {
            if r.live {
                if matches!(kind, "description" | "candidate") {
                    let target = if host { guest } else { &r.host };
                    target.try_send(m).ok()?;
                }
            } else if host && kind == "admit" {
                r.live = true;
                for peer in [&r.host, guest] {
                    peer.try_send(json!({"type":"admitted"})).ok()?;
                }
            } else if host && kind == "reject" {
                r.guest.take();
                r.host.try_send(json!({"type":"left"})).ok()?;
            }
        }
        Some(())
    }
    pub fn leave(&mut self, id: &str, tx: &Tx) {
        let Some(r) = self.0.get_mut(id) else { return };
        let guest = r.guest.as_ref().is_some_and(|g| g.same_channel(tx));
        if r.host.same_channel(tx) || (guest && r.live) {
            self.0.remove(id);
        } else if guest {
            r.guest = None;
            let _ = r.host.try_send(json!({"type":"left"}));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc::channel;
    #[test]
    fn admission_and_cleanup() {
        let mut rooms = Rooms::default();
        let (host, mut h) = channel(8);
        let (guest, mut g) = channel(8);
        let ice = json!([]);
        let id = rooms
            .enter(&json!({"type":"create"}), host.clone(), &ice)
            .unwrap();
        assert_eq!(h.try_recv().unwrap()["id"], id);
        let join = json!({"type":"join","name":"Guest","id":id});
        assert!(rooms.enter(&join, guest.clone(), &ice).is_some());
        assert!(rooms.enter(&join, channel(1).0, &ice).is_none());
        assert_eq!(g.try_recv().unwrap()["type"], "waiting");
        assert_eq!(h.try_recv().unwrap()["type"], "request");
        let offer = json!({"type":"description","description":"test"});
        rooms.route(&id, &guest, json!({"type":"admit"})).unwrap();
        rooms.route(&id, &guest, offer.clone()).unwrap();
        assert!(h.try_recv().is_err());
        rooms.route(&id, &host, json!({"type":"admit"})).unwrap();
        assert_eq!(h.try_recv().unwrap()["type"], "admitted");
        assert_eq!(g.try_recv().unwrap()["type"], "admitted");
        rooms.route(&id, &guest, offer.clone()).unwrap();
        assert_eq!(h.try_recv().unwrap(), offer);
        rooms.leave(&id, &guest);
        assert!(rooms.enter(&join, guest, &ice).is_none());
    }

    #[test]
    fn rejected_guest_cannot_interfere_with_replacement() {
        let mut rooms = Rooms::default();
        let (host, _h) = channel(8);
        let (old, _o) = channel(8);
        let (new, mut n) = channel(8);
        let ice = json!([]);
        let id = rooms
            .enter(&json!({"type":"create"}), host.clone(), &ice)
            .unwrap();
        let join = json!({"type":"join","name":"Guest","id":id});
        rooms.enter(&join, old.clone(), &ice).unwrap();
        rooms.route(&id, &host, json!({"type":"reject"})).unwrap();
        rooms.enter(&join, new.clone(), &ice).unwrap();
        rooms.leave(&id, &old);
        rooms.route(&id, &host, json!({"type":"admit"})).unwrap();
        assert_eq!(n.try_recv().unwrap()["type"], "waiting");
        assert_eq!(n.try_recv().unwrap()["type"], "admitted");
        assert!(rooms
            .route(&id, &old, json!({"type":"candidate"}))
            .is_none());
        rooms.leave(&id, &host);
        assert!(rooms.0.is_empty());
    }
}

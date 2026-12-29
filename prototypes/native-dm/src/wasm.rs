//! Thin local adapter. "state" is private and must never cross the transport.
use crate::{Device, Packet, Record, Result, encode};
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Request {
    Prepare {
        author: String,
        sequence: u32,
    },
    Prekey {
        author: String,
        sequence: u32,
    },
    Authorize {
        state: Device,
        signature: String,
    },
    Send {
        state: Device,
        expected: String,
        peer: Record,
        text: String,
    },
    Receive {
        state: Device,
        expected: String,
        peer: Record,
        packet: Packet,
    },
}

fn response<T: serde::Serialize>(state: &Device, result: T) -> Result<String> {
    serde_json::to_string(&(state, result)).map_err(|_| "serialization")
}

fn run(json: &str) -> Result<String> {
    match serde_json::from_str(json).map_err(|_| "invalid request")? {
        Request::Prepare { author, sequence } => {
            let state = Device::prepare(&author, sequence)?;
            response(&state, encode(state.record().signing_bytes()))
        }
        Request::Prekey { author, sequence } => {
            let state = Device::prepare_mail(&author, sequence)?;
            response(&state, encode(state.record().signing_bytes()))
        }
        Request::Authorize { state, signature } => {
            let state = state.authorize(&crate::decode(&signature)?)?;
            response(&state, state.record())
        }
        Request::Send {
            mut state,
            expected,
            peer,
            text,
        } => {
            let packet = state.send(&expected, &peer, &text)?;
            response(&state, packet)
        }
        Request::Receive {
            mut state,
            expected,
            peer,
            packet,
        } => {
            let text = state.receive(&expected, &peer, &packet)?;
            response(&state, text)
        }
    }
}

#[wasm_bindgen]
pub fn step(json: &str) -> std::result::Result<String, JsError> {
    run(json).map_err(JsError::new)
}

/// Both clients and mailbox hosts use the same owner check, including the
/// canonical libp2p Ed25519 address and strict signature verification.
#[wasm_bindgen]
pub fn verify_owner(author: &str, bytes: &[u8], signature: &[u8]) -> bool {
    let (Ok(key), Ok(sig)) = (
        crate::authority::owner_key(author),
        ed25519_dalek::Signature::from_slice(signature),
    ) else {
        return false;
    };
    key.verify_strict(bytes, &sig).is_ok()
}

#[wasm_bindgen]
pub fn verify_package(expected: &str, json: &str) -> bool {
    let Ok(record) = serde_json::from_str::<Record>(json) else {
        return false;
    };
    record.version == 2 && record.verify(expected, &crate::Provider::default()).is_ok()
}

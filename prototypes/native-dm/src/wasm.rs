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

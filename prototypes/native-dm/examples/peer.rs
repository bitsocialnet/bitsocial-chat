//! Single-use interop probe. The native process keeps the dedicated keys.
//! Only public grants and MLS packets cross the test pipe. No network or files.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use bitsocial_chat_m0::{Device, Packet, Record, Result};
use serde::de::DeserializeOwned;
use std::io::{self, BufRead, Write};

fn read<T: DeserializeOwned>() -> Result<T> {
    let line = io::stdin()
        .lock()
        .lines()
        .next()
        .ok_or("closed pipe")?
        .map_err(|_| "read")?;
    serde_json::from_str(&line).map_err(|_| "invalid input")
}

fn publish(value: &impl serde::Serialize) -> Result<()> {
    let mut pipe = io::stdout().lock();
    serde_json::to_writer(&mut pipe, value).map_err(|_| "encode")?;
    pipe.write_all(b"\n")
        .and_then(|_| pipe.flush())
        .map_err(|_| "write")
}

fn main() -> Result<()> {
    let (author, expected): (String, String) = read()?;
    let draft = Device::prepare(&author, 1)?;
    publish(draft.record())?;
    let signature: String = read()?;
    let mut native = draft.authorize(&B64.decode(signature).map_err(|_| "signature")?)?;
    publish(native.record())?;

    let (peer, packet): (Record, Packet) = read()?;
    if native.receive(&expected, &peer, &packet)? != "hello from Seedit 👋" {
        return Err("wrong message");
    }
    let bytes = serde_json::to_vec(&native).map_err(|_| "save")?;
    drop(native);
    let mut restored: Device = serde_json::from_slice(&bytes).map_err(|_| "restore")?;
    publish(&restored.send(&expected, &peer, "hello from native 📨")?)
}

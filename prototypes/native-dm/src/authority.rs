//! Verify Seedit author → dedicated device. The owner signing key stays in the app.
use crate::{Provider, Result, SUITE, decode, encode};
use ed25519_dalek::{Signature, VerifyingKey};
use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use web_time::{SystemTime, UNIX_EPOCH};

pub(crate) const TTL: u64 = 86_400;
// Start new grants slightly in the past for skew between honest clocks.
// This margin is inside the signed lifetime. Verification never extends expiry.
const CLOCK_MARGIN: u64 = 30;
pub(crate) const MAIL_TTL: u64 = 14 * TTL;
const DOMAIN: &str = "bitsocial-chat/m0/device/v1";
const MAIL_DOMAIN: &str = "bitsocial-chat/m1/device/v2";
const ED25519_ID: [u8; 6] = [0, 36, 8, 1, 18, 32]; // identity multihash of libp2p Ed25519 key

#[derive(Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Record {
    pub version: u8,
    pub author: String,
    pub sequence: u32,
    pub not_before: u64,
    pub expires: u64,
    pub key_package: String,
    pub signature: String,
}

fn now() -> Result<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|_| "clock")
}

pub(crate) fn owner_key(author: &str) -> Result<VerifyingKey> {
    // M0 supports only canonical, inline Ed25519 peer IDs (no alias or wallet).
    if author.len() != 52 {
        return Err("unsupported author");
    }
    let bytes = bs58::decode(author)
        .into_vec()
        .map_err(|_| "author encoding")?;
    let key = bytes.strip_prefix(&ED25519_ID).ok_or("author type")?;
    VerifyingKey::from_bytes(key.try_into().map_err(|_| "author length")?).map_err(|_| "author key")
}

impl Record {
    pub(crate) fn draft(
        author: &str,
        sequence: u32,
        package: &KeyPackage,
        version: u8,
    ) -> Result<Self> {
        owner_key(author)?;
        if sequence == 0 {
            return Err("sequence");
        }
        let not_before = now()?.checked_sub(CLOCK_MARGIN).ok_or("clock")?;
        Ok(Self {
            version,
            author: author.to_owned(),
            sequence,
            not_before,
            expires: not_before + if version == 2 { MAIL_TTL } else { TTL },
            key_package: encode(
                package
                    .tls_serialize_detached()
                    .map_err(|_| "package encoding")?,
            ),
            signature: String::new(),
        })
    }

    pub fn signing_bytes(&self) -> Vec<u8> {
        let domain = if self.version == 2 {
            MAIL_DOMAIN
        } else {
            DOMAIN
        };
        format!(
            "{domain}\n{}\n{}\n{}\n{}\n{}",
            self.author, self.sequence, self.not_before, self.expires, self.key_package
        )
        .into_bytes()
    }

    pub(crate) fn verify(&self, expected: &str, provider: &Provider) -> Result<KeyPackage> {
        if !matches!(self.version, 1 | 2) || self.sequence == 0 || self.author != expected {
            return Err("wrong author or record version");
        }
        let clock = now()?;
        let ttl = if self.version == 2 { MAIL_TTL } else { TTL };
        if self.not_before == 0
            || self.not_before > clock
            || self.expires <= clock
            || self.expires - self.not_before > ttl
        {
            return Err("invalid authorization lifetime");
        }
        if self.key_package.len() > 8192 || self.signature.len() != 86 {
            return Err("record size");
        }
        let owner = owner_key(expected)?;
        let signature =
            Signature::from_slice(&decode(&self.signature)?).map_err(|_| "signature")?;
        owner
            .verify_strict(&self.signing_bytes(), &signature)
            .map_err(|_| "owner signature")?;
        let package = KeyPackageIn::tls_deserialize_exact(decode(&self.key_package)?)
            .map_err(|_| "key package")?
            .validate(provider.crypto(), ProtocolVersion::Mls10)
            .map_err(|_| "invalid key package")?;
        let leaf = package.leaf_node();
        if package.ciphersuite() != SUITE
            || leaf.credential().credential_type() != CredentialType::Basic
            || leaf.credential().serialized_content() != expected.as_bytes()
            || leaf.signature_key().as_slice() == owner.as_bytes()
        {
            return Err("wrong device credential");
        }
        Ok(package)
    }

    pub(crate) fn check_pin(&self, pinned: &Self) -> Result<()> {
        if self.author != pinned.author {
            return Err("different peer");
        }
        if self.sequence < pinned.sequence {
            return Err("stale authorization");
        }
        if self.sequence > pinned.sequence {
            return Err("device change requires reauthorization");
        }
        if self != pinned {
            return Err("conflicting authorization");
        }
        Ok(())
    }
}

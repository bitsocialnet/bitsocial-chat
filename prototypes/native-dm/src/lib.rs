//! Each session is one pair of authorized devices. Delivery sits outside this core.
mod authority;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use authority::Record;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto as Provider;

const SUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
pub type Result<T> = std::result::Result<T, &'static str>;

fn encode(value: impl AsRef<[u8]>) -> String {
    B64.encode(value)
}

fn decode(value: &str) -> Result<Vec<u8>> {
    B64.decode(value).map_err(|_| "base64url")
}

/// The encrypted portion of a delivery.
#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Packet {
    pub version: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub welcome: Option<String>,
    pub message: String,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Session {
    peer: Record,
    group: String,
}

/// Private, version-specific snapshot. Never log or send it. Each operation restores
/// a fresh provider so a rejected packet cannot consume a Welcome or message key.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Device {
    local: Record,
    session: Option<Session>,
    store: Vec<(String, String)>,
}

struct Verified {
    provider: Provider,
    own: KeyPackage,
    peer: KeyPackage,
}

fn credential(author: &str, signer: &SignatureKeyPair) -> CredentialWithKey {
    CredentialWithKey {
        credential: BasicCredential::new(author.as_bytes().to_vec()).into(),
        signature_key: signer.to_public_vec().into(),
    }
}

fn snapshot(provider: &Provider) -> Result<Vec<(String, String)>> {
    let values = provider.storage().values.read().map_err(|_| "storage")?;
    Ok(values.iter().map(|(k, v)| (encode(k), encode(v))).collect())
}

impl Device {
    /// Return a local draft. Ask the author to sign only record().signing_bytes().
    pub fn prepare(author: &str, sequence: u32) -> Result<Self> {
        Self::prepare_version(author, sequence, 1)
    }

    /// One owner-authorized device per M1 session. Longer lifetime for offline delivery.
    pub fn prepare_mail(author: &str, sequence: u32) -> Result<Self> {
        Self::prepare_version(author, sequence, 2)
    }

    fn prepare_version(author: &str, sequence: u32, version: u8) -> Result<Self> {
        let ttl = if version == 2 {
            authority::MAIL_TTL
        } else {
            authority::TTL
        };
        let provider = Provider::default();
        let signer =
            SignatureKeyPair::new(SUITE.signature_algorithm()).map_err(|_| "device key")?;
        signer.store(provider.storage()).map_err(|_| "store key")?;
        let bundle = KeyPackage::builder()
            .key_package_lifetime(Lifetime::new(ttl))
            .build(SUITE, &provider, &signer, credential(author, &signer))
            .map_err(|_| "build package")?;
        Ok(Self {
            local: Record::draft(author, sequence, bundle.key_package(), version)?,
            session: None,
            store: snapshot(&provider)?,
        })
    }

    pub fn record(&self) -> &Record {
        &self.local
    }

    fn ratchet_config(&self) -> SenderRatchetConfiguration {
        let default = SenderRatchetConfiguration::default();
        if self.local.version == 2 {
            // M1 permits one full 16-envelope inbox in arbitrary order.
            // Retain skipped keys only for this bounded window.
            SenderRatchetConfiguration::new(16, default.maximum_forward_distance())
        } else {
            default
        }
    }

    pub fn authorize(mut self, signature: &[u8]) -> Result<Self> {
        if !self.local.signature.is_empty() {
            return Err("already authorized");
        }
        self.local.signature = encode(signature);
        self.local
            .verify(&self.local.author, &Provider::default())?;
        Ok(self)
    }

    fn verify(&self, expected: &str, peer: &Record) -> Result<Verified> {
        if peer.version != self.local.version {
            return Err("device protocol mismatch");
        }
        if expected == self.local.author {
            return Err("self contact");
        }
        let provider = Provider::default();
        let own = self.local.verify(&self.local.author, &provider)?;
        let other = peer.verify(expected, &provider)?;
        if let Some(session) = &self.session {
            peer.check_pin(&session.peer)?;
        }
        if own.leaf_node().signature_key() == other.leaf_node().signature_key() {
            return Err("shared device key");
        }
        {
            let mut store = provider.storage().values.write().map_err(|_| "storage")?;
            for (key, value) in &self.store {
                store.insert(decode(key)?, decode(value)?);
            }
        }
        Ok(Verified {
            provider,
            own,
            peer: other,
        })
    }

    fn commit(&mut self, provider: &Provider, group: &MlsGroup, peer: &Record) -> Result<()> {
        self.store = snapshot(provider)?;
        self.session = Some(Session {
            peer: peer.clone(),
            group: encode(group.group_id().as_slice()),
        });
        Ok(())
    }

    pub fn send(&mut self, expected: &str, peer: &Record, text: &str) -> Result<Packet> {
        validate_text(text)?;
        let verified = self.verify(expected, peer)?;
        let provider = &verified.provider;
        let signer = SignatureKeyPair::read(
            provider.storage(),
            verified.own.leaf_node().signature_key().as_slice(),
            SUITE.signature_algorithm(),
        )
        .ok_or("missing device key")?;

        let (mut group, welcome) = match &self.session {
            Some(session) => (session.load(provider)?, None),
            None => {
                let config = MlsGroupCreateConfig::builder()
                    .ciphersuite(SUITE)
                    .sender_ratchet_configuration(self.ratchet_config())
                    .use_ratchet_tree_extension(true)
                    .build();
                let mut group = MlsGroup::new(
                    provider,
                    &signer,
                    &config,
                    credential(&self.local.author, &signer),
                )
                .map_err(|_| "create group")?;
                let (_, welcome, _) = group
                    .add_members(provider, &signer, std::slice::from_ref(&verified.peer))
                    .map_err(|_| "add peer")?;
                group.merge_pending_commit(provider).map_err(|_| "commit")?;
                (group, Some(wire(welcome)?))
            }
        };
        verified.check_members(&group)?;
        let message = group
            .create_message(provider, &signer, text.as_bytes())
            .map_err(|_| "encrypt")?;
        let packet = Packet {
            version: 1,
            welcome,
            message: wire(message)?,
        };
        self.commit(provider, &group, peer)?;
        Ok(packet)
    }

    pub fn receive(&mut self, expected: &str, peer: &Record, packet: &Packet) -> Result<String> {
        if packet.version != 1 {
            return Err("packet version");
        }
        let verified = self.verify(expected, peer)?;
        let provider = &verified.provider;
        let mut group = match (&self.session, &packet.welcome) {
            (Some(session), None) => session.load(provider)?,
            (None, Some(bytes)) => {
                let MlsMessageBodyIn::Welcome(welcome) = parse(bytes)?.extract() else {
                    return Err("expected Welcome");
                };
                let config = MlsGroupJoinConfig::builder()
                    .sender_ratchet_configuration(self.ratchet_config())
                    .use_ratchet_tree_extension(true)
                    .build();
                StagedWelcome::new_from_welcome(provider, &config, welcome, None)
                    .map_err(|_| "invalid Welcome")?
                    .into_group(provider)
                    .map_err(|_| "join")?
            }
            _ => return Err("missing or repeated Welcome"),
        };
        let peer_index = verified.check_members(&group)?;
        let message = parse(&packet.message)?
            .try_into_protocol_message()
            .map_err(|_| "MLS packet")?;
        if message.wire_format() != WireFormat::PrivateMessage
            || message.content_type() != ContentType::Application
        {
            return Err("expected private application message");
        }
        let processed = group
            .process_message(provider, message)
            .map_err(|_| "invalid or repeated message")?;
        if processed.sender() != &Sender::Member(peer_index)
            || processed.credential() != verified.peer.leaf_node().credential()
        {
            return Err("unexpected sender");
        }
        let ProcessedMessageContent::ApplicationMessage(payload) = processed.into_content() else {
            return Err("expected text");
        };
        let text = String::from_utf8(payload.into_bytes()).map_err(|_| "invalid UTF-8")?;
        validate_text(&text)?;
        self.commit(provider, &group, peer)?;
        Ok(text)
    }
}

impl Session {
    fn load(&self, provider: &Provider) -> Result<MlsGroup> {
        MlsGroup::load(
            provider.storage(),
            &GroupId::from_slice(&decode(&self.group)?),
        )
        .map_err(|_| "load group")?
        .ok_or("missing group")
    }
}

impl Verified {
    // Successful MLS processing alone does not establish a Bitsocial identity.
    fn check_members(&self, group: &MlsGroup) -> Result<LeafNodeIndex> {
        if group.ciphersuite() != SUITE || group.members().count() != 2 {
            return Err("unexpected group");
        }
        let mut peer_index = None;
        for member in group.members() {
            let leaf = if member.index == group.own_leaf_index() {
                self.own.leaf_node()
            } else {
                peer_index = Some(member.index);
                self.peer.leaf_node()
            };
            if &member.credential != leaf.credential()
                || member.signature_key != leaf.signature_key().as_slice()
            {
                return Err("unauthorized group member");
            }
        }
        peer_index.ok_or("missing peer")
    }
}

fn validate_text(text: &str) -> Result<()> {
    if (1..=4096).contains(&text.len()) {
        Ok(())
    } else {
        Err("text size")
    }
}

fn wire(message: MlsMessageOut) -> Result<String> {
    Ok(encode(
        message
            .tls_serialize_detached()
            .map_err(|_| "MLS encoding")?,
    ))
}

fn parse(encoded: &str) -> Result<MlsMessageIn> {
    if encoded.len() > 65_536 {
        return Err("packet size");
    }
    // OpenMLS enforces MLS 1.0 and complete consumption of the TLS frame.
    MlsMessageIn::tls_deserialize_exact(decode(encoded)?).map_err(|_| "invalid MLS message")
}

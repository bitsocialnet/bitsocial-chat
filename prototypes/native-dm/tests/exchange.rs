//! Offline tests also compiled unchanged for the mobile smoke runs.
//! Fixed *test-only* owner keys. The browser test uses fresh real Seedit owners.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use bitsocial_chat_m0::{Device, Packet, Record};
use ed25519_dalek::{Signer, SigningKey};

struct Owner {
    address: String,
    key: SigningKey,
}

impl Owner {
    fn new(index: u8) -> Self {
        let key = SigningKey::from_bytes(&[index; 32]);
        let mut bytes = vec![0, 36, 8, 1, 18, 32];
        bytes.extend(key.verifying_key().as_bytes());
        Self {
            address: bs58::encode(bytes).into_string(),
            key,
        }
    }

    fn device(&self, sequence: u32) -> Device {
        let draft = Device::prepare(&self.address, sequence).unwrap();
        let signature = self.key.sign(&draft.record().signing_bytes());
        draft.authorize(&signature.to_bytes()).unwrap()
    }

    fn sign(&self, mut record: Record) -> Record {
        record.signature = B64.encode(self.key.sign(&record.signing_bytes()).to_bytes());
        record
    }
}

fn restart(device: Device) -> Device {
    serde_json::from_slice(&serde_json::to_vec(&device).unwrap()).unwrap()
}

fn corrupt(value: &str) -> String {
    let mut bytes = B64.decode(value).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    B64.encode(bytes)
}

#[test]
fn exchange_restart_reply_and_crossed_sends() {
    let mut a = Owner::new(1).device(1);
    let mut b = Owner::new(2).device(1);
    let (alice, bob) = (a.record().clone(), b.record().clone());
    let first = a.send(&bob.author, &bob, "first message ✉️").unwrap();
    let wire = serde_json::to_string(&first).unwrap();
    assert!(
        !wire.contains("first message")
            && !wire.contains(&alice.author)
            && !wire.contains(&bob.author)
    );
    assert!(first.welcome.is_some());
    let first: Packet = serde_json::from_str(&wire).unwrap();
    b = restart(b);
    assert_eq!(
        b.receive(&alice.author, &alice, &first).unwrap(),
        "first message ✉️"
    );
    a = restart(a);
    b = restart(b);
    let reply = b.send(&alice.author, &alice, "reply").unwrap();
    assert!(reply.welcome.is_none());
    let follow = a.send(&bob.author, &bob, "crossed").unwrap();
    assert_eq!(a.receive(&bob.author, &bob, &reply).unwrap(), "reply");
    assert_eq!(
        b.receive(&alice.author, &alice, &follow).unwrap(),
        "crossed"
    );
    a = restart(a);
    assert!(a.receive(&bob.author, &bob, &reply).is_err());
    let next = b.send(&alice.author, &alice, "after replay").unwrap();
    assert_eq!(a.receive(&bob.author, &bob, &next).unwrap(), "after replay");
}

#[test]
fn invalid_first_packets_never_consume_the_package() {
    let mut a = Owner::new(1).device(1);
    let mut b = Owner::new(2).device(1);
    let alice = a.record().clone();
    let packet = a.send(&b.record().author, b.record(), "intact").unwrap();
    let before = serde_json::to_vec(&b).unwrap();
    let mut wrong_version = packet.clone();
    let mut bytes = B64.decode(&packet.message).unwrap();
    bytes[1] = 2;
    wrong_version.message = B64.encode(bytes);
    for bad in [
        Packet {
            message: corrupt(&packet.message),
            ..packet.clone()
        },
        Packet {
            welcome: packet.welcome.as_deref().map(corrupt),
            ..packet.clone()
        },
        Packet {
            version: 2,
            ..packet.clone()
        },
        Packet {
            welcome: None,
            ..packet.clone()
        },
        Packet {
            message: "x".repeat(65_537),
            ..packet.clone()
        },
        Packet {
            message: packet.welcome.clone().unwrap(),
            ..packet.clone()
        },
        wrong_version,
    ] {
        assert!(b.receive(&alice.author, &alice, &bad).is_err());
        assert!(serde_json::to_vec(&b).unwrap() == before);
    }
    assert_eq!(b.receive(&alice.author, &alice, &packet).unwrap(), "intact");
    assert!(b.receive(&alice.author, &alice, &packet).is_err());
}

#[test]
fn owner_signatures_and_credential_must_match_expected_author() {
    let owner = Owner::new(1);
    let mut a = owner.device(1);
    let bob = Owner::new(2);
    let b = bob.device(1);
    let other = Owner::new(3).device(1);
    let grant = b.record().clone();
    let draft = Device::prepare(&owner.address, 1).unwrap();
    let wrong = bob.key.sign(&draft.record().signing_bytes());
    assert!(draft.authorize(&wrong.to_bytes()).is_err());
    assert!(Device::prepare("bob.bso", 1).is_err());
    assert!(Device::prepare(&owner.address, 0).is_err());
    let mut changed = grant.clone();
    changed.sequence += 1;
    let mut foreign_credential = grant.clone();
    foreign_credential.key_package = other.record().key_package.clone();
    let mut broken_package = grant.clone();
    broken_package.key_package = corrupt(&grant.key_package);
    let mut expired = grant.clone();
    expired.not_before -= 86_401;
    expired.expires -= 86_401;
    let mut future = grant.clone();
    future.not_before += 3600;
    future.expires += 3600;
    let mut too_long = grant.clone();
    too_long.expires += 1;
    for bad in [
        changed,
        other.record().clone(),
        owner.sign(grant.clone()),
        bob.sign(foreign_credential),
        bob.sign(broken_package),
        bob.sign(expired),
        bob.sign(future),
        bob.sign(too_long),
        Record {
            version: 2,
            ..grant.clone()
        },
    ] {
        assert!(a.send(&bob.address, &bad, "rejected").is_err());
    }
    assert!(
        a.send(&owner.address, &owner.device(2).record().clone(), "self")
            .is_err()
    );
    assert!(a.send(&bob.address, &grant, "").is_err());
    assert!(a.send(&bob.address, &grant, &"é".repeat(2049)).is_err());
    assert!(a.send(&bob.address, &grant, &"é".repeat(2048)).is_ok());
}

#[test]
fn authorization_survives_restart_and_pins_exact_device() {
    let owner = Owner::new(1);
    let mut a = owner.device(2);
    let bob = Owner::new(2);
    let mut b = bob.device(2);
    let packet = a.send(&bob.address, b.record(), "intended").unwrap();
    // Same author, legitimate second device. The MLS sender must match the supplied grant.
    let other = owner.device(2);
    assert_eq!(
        b.receive(&owner.address, other.record(), &packet).err(),
        Some("unauthorized group member")
    );
    assert_eq!(
        b.receive(&owner.address, a.record(), &packet).unwrap(),
        "intended"
    );
    b = restart(b);
    for (sequence, reason) in [
        (1, "stale authorization"),
        (2, "conflicting authorization"),
        (3, "device change requires reauthorization"),
    ] {
        let alternate = owner.device(sequence);
        assert_eq!(
            b.send(&owner.address, alternate.record(), "stop").err(),
            Some(reason)
        );
    }
    let reply = b.send(&owner.address, a.record(), "continue").unwrap();
    assert_eq!(
        a.receive(&bob.address, b.record(), &reply).unwrap(),
        "continue"
    );
}

#[test]
fn a_valid_mls_group_with_a_third_member_is_not_a_dm() {
    // An authorized owner can legitimately create a larger MLS group. The
    // receiving client must still enforce the two-person policy before saving.
    use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
    use openmls::prelude::*;
    use openmls_basic_credential::SignatureKeyPair;
    use openmls_rust_crypto::OpenMlsRustCrypto;

    let alice = Owner::new(1);
    let mut b = Owner::new(2).device(1);
    let c = Owner::new(3).device(1);
    let provider = OpenMlsRustCrypto::default();
    let suite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
    let key = SignatureKeyPair::new(suite.signature_algorithm()).unwrap();
    let credential = CredentialWithKey {
        credential: BasicCredential::new(alice.address.as_bytes().to_vec()).into(),
        signature_key: key.to_public_vec().into(),
    };
    let package = KeyPackage::builder()
        .build(suite, &provider, &key, credential.clone())
        .unwrap();
    let grant = alice.sign(Record {
        key_package: B64.encode(package.key_package().tls_serialize_detached().unwrap()),
        ..alice.device(1).record().clone()
    });

    let config = MlsGroupCreateConfig::builder()
        .ciphersuite(suite)
        .use_ratchet_tree_extension(true)
        .build();
    let mut group = MlsGroup::new(&provider, &key, &config, credential).unwrap();
    let packages = [b.record(), c.record()].map(|record| {
        KeyPackageIn::tls_deserialize_exact(B64.decode(&record.key_package).unwrap())
            .unwrap()
            .validate(provider.crypto(), ProtocolVersion::Mls10)
            .unwrap()
    });
    let (_, welcome, _) = group.add_members(&provider, &key, &packages).unwrap();
    group.merge_pending_commit(&provider).unwrap();
    let message = group
        .create_message(&provider, &key, b"wrong audience")
        .unwrap();
    let packet = Packet {
        version: 1,
        welcome: Some(B64.encode(welcome.tls_serialize_detached().unwrap())),
        message: B64.encode(message.tls_serialize_detached().unwrap()),
    };
    assert_eq!(
        b.receive(&alice.address, &grant, &packet).err(),
        Some("unexpected group")
    );
}

#[test]
fn fresh_authorization_covers_the_observed_android_clock_offset() {
    let before = web_time::SystemTime::now()
        .duration_since(web_time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let grant = Owner::new(1).device(1).record().clone();
    let receiver_clock = before - 8;
    assert!((grant.not_before..grant.expires).contains(&receiver_clock));
    assert_eq!(grant.expires - grant.not_before, 86_400);
}

#[test]
fn mail_grants_are_distinct_and_a_full_inbox_can_arrive_backwards() {
    fn mail(owner: Owner) -> Device {
        let draft = Device::prepare_mail(&owner.address, 1).unwrap();
        let signature = owner.key.sign(&draft.record().signing_bytes());
        draft.authorize(&signature.to_bytes()).unwrap()
    }
    let mut a = mail(Owner::new(1));
    let mut b = mail(Owner::new(2));
    let old = Owner::new(2).device(1);
    let (alice, bob) = (a.record().clone(), b.record().clone());
    assert_eq!(bob.version, 2);
    assert_eq!(bob.expires - bob.not_before, 14 * 86_400);
    assert_eq!(
        a.send(&bob.author, old.record(), "mixed").err(),
        Some("device protocol mismatch")
    );
    let first = a.send(&bob.author, &bob, "request").unwrap();
    b.receive(&alice.author, &alice, &first).unwrap();
    let mut packets = vec![];
    for index in 0..16 {
        let text = index.to_string();
        let packet = a.send(&bob.author, &bob, &text).unwrap();
        let reply = b.send(&alice.author, &alice, &text).unwrap();
        packets.push((text, packet, reply));
    }
    a = restart(a);
    b = restart(b);
    for (text, packet, reply) in packets.into_iter().rev() {
        assert_eq!(b.receive(&alice.author, &alice, &packet), Ok(text.clone()));
        assert_eq!(a.receive(&bob.author, &bob, &reply), Ok(text));
        assert!(b.receive(&alice.author, &alice, &packet).is_err());
    }
}

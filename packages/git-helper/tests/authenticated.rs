#![cfg(unix)]
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ed25519_dalek::{Signature, SigningKey, Verifier};
use git2::Repository;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::TcpListener,
    os::unix::fs::PermissionsExt,
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
fn verify_envelope(value: &Value, path: &str, public: &str) {
    assert_eq!(value["version"], 2);
    assert_eq!(value["method"], "POST");
    assert_eq!(value["path"], path);
    assert_eq!(value["environment"], "local");
    assert_eq!(value["account_id"], "acct_invited_member");
    assert_eq!(value["key_id"], format!("key_{public}"));
    assert_eq!(value["public_key"], public);
    assert_eq!(
        value["payload_sha256"],
        hex::encode(Sha256::digest(
            serde_jcs::to_vec(&value["payload"]).unwrap()
        ))
    );
    let mut signed = value.as_object().unwrap().clone();
    signed.remove("payload");
    signed.remove("signature");
    let message = format!(
        "permahub-request-v2\n{}\n",
        String::from_utf8(serde_jcs::to_vec(&signed).unwrap()).unwrap()
    );
    SigningKey::from_bytes(&[42; 32])
        .verifying_key()
        .verify(
            message.as_bytes(),
            &Signature::from_slice(&hex::decode(value["signature"].as_str().unwrap()).unwrap())
                .unwrap(),
        )
        .unwrap();
}
#[test]
fn saved_account_clone_and_collaborator_push_use_private_signed_transport() {
    let source = tempfile::tempdir().unwrap();
    let repo = Repository::init(source.path()).unwrap();
    let content: Vec<u8> = (0..1_100_001).map(|i| (i % 251) as u8).collect();
    let blob = repo.blob(&content).unwrap();
    let mut tree = repo.treebuilder(None).unwrap();
    tree.insert("private.bin", blob, 0o100644).unwrap();
    let tree_id = tree.write().unwrap();
    let tree = repo.find_tree(tree_id).unwrap();
    let signature = git2::Signature::now("Fixture", "fixture@example.invalid").unwrap();
    let commit = repo
        .commit(
            Some("refs/heads/main"),
            &signature,
            &signature,
            "Private fixture",
            &tree,
            &[],
        )
        .unwrap();
    let odb = repo.odb().unwrap();
    let mut objects = HashMap::new();
    for id in [blob, tree_id, commit] {
        let value = odb.read(id).unwrap();
        objects.insert(
            id.to_string(),
            (value.kind().str().to_string(), value.data().to_vec()),
        );
    }
    let owner = format!("ed25519:{}", "c".repeat(64));
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    listener.set_nonblocking(true).unwrap();
    let api = format!("http://{address}");
    let home = tempfile::tempdir().unwrap();
    let directory = home.path().join(".permahub");
    std::fs::create_dir(&directory).unwrap();
    std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o700)).unwrap();
    let signing = SigningKey::from_bytes(&[42; 32]);
    let public = hex::encode(signing.verifying_key().as_bytes());
    let key = directory.join("key.json");
    std::fs::write(&key, serde_json::to_vec(&json!({"version":1,"algorithm":"ed25519","public_key":public,"private_key":hex::encode(signing.to_bytes())})).unwrap()).unwrap();
    std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o600)).unwrap();
    let binding_id = hex::encode(Sha256::digest(format!("{api}\nlocal\n{public}")));
    let binding = directory.join(format!("account-{}.json", &binding_id[..32]));
    std::fs::write(&binding, serde_json::to_vec(&json!({"api":api,"environment":"local","account_id":"acct_invited_member","key_id":format!("key_{public}"),"public_key":public})).unwrap()).unwrap();
    std::fs::set_permissions(&binding, std::fs::Permissions::from_mode(0o600)).unwrap();
    // Test-only native storage receipt. The auth bridge itself runs the real CLI,
    // reads its real private file and signs canonical requests across the Rust pipe.
    let cli_source = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../cli/src/index.ts")
        .canonicalize()
        .unwrap();
    let bridge = home.path().join("permahub-fixture-cli");
    std::fs::write(&bridge, format!("#!/usr/bin/env bun\nimport {{ main }} from {};\nif(process.argv[2] === 'storage-upload') {{ const input = await Bun.stdin.json(); console.log(JSON.stringify({{version:1,id:Buffer.from(input.content_sha256,'hex').toString('base64url'),backend:'irys',network:'irys-devnet',verified:true,content_sha256:input.content_sha256}})); }} else {{ await main(); }}\n", serde_json::to_string(&cli_source.to_string_lossy()).unwrap())).unwrap();
    std::fs::set_permissions(&bridge, std::fs::Permissions::from_mode(0o700)).unwrap();
    let done = Arc::new(AtomicBool::new(false));
    let stop = done.clone();
    let writes_allowed = Arc::new(AtomicBool::new(false));
    let allowed = writes_allowed.clone();
    let denied_writes = Arc::new(AtomicUsize::new(0));
    let denied = denied_writes.clone();
    let registered = Arc::new(AtomicUsize::new(0));
    let registrations = registered.clone();
    let write_refs = Arc::new(AtomicUsize::new(0));
    let ref_writes = write_refs.clone();
    let public_gets = Arc::new(AtomicUsize::new(0));
    let gets = public_gets.clone();
    let canonical_owner = owner.clone();
    let public_for_server = public.clone();
    let server = thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            let (mut stream, _) = match listener.accept() {
                Ok(value) => value,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(2));
                    continue;
                }
                Err(error) => panic!("{error}"),
            };
            stream
                .set_read_timeout(Some(Duration::from_secs(10)))
                .unwrap();
            let mut bytes = Vec::new();
            let mut buffer = [0u8; 8192];
            let header_end = loop {
                let read = stream.read(&mut buffer).unwrap();
                assert!(read > 0);
                bytes.extend_from_slice(&buffer[..read]);
                if let Some(end) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
                    break end + 4;
                }
            };
            let headers = String::from_utf8_lossy(&bytes[..header_end]);
            let first = headers.lines().next().unwrap();
            let method = first.split_whitespace().next().unwrap().to_string();
            let path = first.split_whitespace().nth(1).unwrap().to_string();
            let length = headers
                .lines()
                .find_map(|line| {
                    line.to_lowercase()
                        .strip_prefix("content-length:")
                        .map(|rest| rest.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            while bytes.len() < header_end + length {
                let read = stream.read(&mut buffer).unwrap();
                assert!(read > 0);
                bytes.extend_from_slice(&buffer[..read]);
            }
            let (status, response) = if method != "POST" {
                gets.fetch_add(1, Ordering::Relaxed);
                (404, json!({"error":"Private content"}))
            } else {
                let envelope: Value =
                    serde_json::from_slice(&bytes[header_end..header_end + length]).unwrap();
                verify_envelope(&envelope, &path, &public_for_server);
                if path == "/api/v2/bucket/repos/query" {
                    assert_eq!(envelope["action"], "bucket.repos.query");
                    (
                        200,
                        json!({"items":[{"bucket_id":"bucket-private","name":"repo","legacy_owner":canonical_owner}],"next_cursor":null}),
                    )
                } else if path == "/api/v2/bucket/bucket-private/git/read" {
                    assert_eq!(envelope["action"], "bucket.git.read");
                    assert_eq!(envelope["payload"]["repo"], "repo");
                    if envelope["payload"]["kind"] == "refs" {
                        (
                            200,
                            json!({"head":"refs/heads/main","refs":{"refs/heads/main":commit.to_string()}}),
                        )
                    } else {
                        let sha = envelope["payload"]["sha"].as_str().unwrap();
                        let (kind, data) = objects.get(sha).unwrap();
                        (
                            200,
                            json!({"mapping":{"git_sha1":sha,"tx_id":"a".repeat(43),"object_type":kind,"size":data.len(),"chunked":false},"content_base64":URL_SAFE_NO_PAD.encode(data)}),
                        )
                    }
                } else if path == "/api/v2/legacy-alias/write" {
                    assert_eq!(envelope["action"], "legacy_alias_write");
                    assert_eq!(envelope["payload"]["legacy_owner"], canonical_owner);
                    assert_eq!(envelope["payload"]["repo"], "repo");
                    if !allowed.load(Ordering::Relaxed) {
                        denied.fetch_add(1, Ordering::Relaxed);
                        (
                            403,
                            json!({"error":{"code":"FORBIDDEN","message":"Viewer cannot write","retryable":false}}),
                        )
                    } else {
                        match envelope["payload"]["action"].as_str().unwrap() {
                            "objects.register" => {
                                registrations.fetch_add(1, Ordering::Relaxed);
                            }
                            "refs/update" => {
                                ref_writes.fetch_add(1, Ordering::Relaxed);
                            }
                            action => panic!("unexpected {action}"),
                        }
                        (200, json!({"status":"accepted","receipt":{}}))
                    }
                } else {
                    panic!("Unexpected private API route {path}")
                }
            };
            let body = serde_json::to_vec(&response).unwrap();
            write!(stream, "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).unwrap();
            stream.write_all(&body).unwrap();
        }
    });
    let destination = tempfile::tempdir().unwrap();
    let binary = std::path::Path::new(env!("CARGO_BIN_EXE_git-remote-permahub"))
        .parent()
        .unwrap();
    let git = |arguments: &[&str]| {
        Command::new("git")
            .args(arguments)
            .current_dir(destination.path())
            .env("HOME", home.path())
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("PERMAHUB_API_URL", &api)
            .env("PERMAHUB_ENVIRONMENT", "local")
            .env("PERMAHUB_CLI_BIN", &bridge)
            .env_remove("PERMAHUB_KEY_PASSPHRASE")
            .env_remove("PERMAHUB_KEY_FILE")
            .env("GIT_EXEC_PATH", binary)
            .env(
                "PATH",
                format!("{}:{}", binary.display(), std::env::var("PATH").unwrap()),
            )
            .output()
            .unwrap()
    };
    let mut probe = Command::new(&bridge)
        .arg("git-auth")
        .env("HOME", home.path())
        .env("PERMAHUB_API_URL", &api)
        .env("PERMAHUB_ENVIRONMENT", "local")
        .env_remove("PERMAHUB_KEY_PASSPHRASE")
        .env_remove("PERMAHUB_KEY_FILE")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    probe
        .stdin
        .take()
        .unwrap()
        .write_all(
            &serde_json::to_vec(
                &json!({"operation":"discover","api":api,"owner":owner,"repo":"repo"}),
            )
            .unwrap(),
        )
        .unwrap();
    let probe = probe.wait_with_output().unwrap();
    assert!(
        probe.status.success(),
        "{}",
        String::from_utf8_lossy(&probe.stderr)
    );
    let discovery: Value = serde_json::from_slice(&probe.stdout).unwrap();
    assert_eq!(
        discovery["managed"], true,
        "unexpected discovery {discovery}"
    );
    let cloned = git(&["clone", &format!("permahub://{owner}/repo"), "clone"]);
    if !cloned.status.success() {
        done.store(true, Ordering::Relaxed);
        server.join().unwrap();
        panic!("{}", String::from_utf8_lossy(&cloned.stderr));
    }
    assert_eq!(
        std::fs::read(destination.path().join("clone/private.bin")).unwrap(),
        content
    );
    let viewer = git(&["-C", "clone", "push", "origin", ":refs/heads/main"]);
    writes_allowed.store(true, Ordering::Relaxed);
    let collaborator = git(&["-C", "clone", "push", "origin", "HEAD:refs/heads/review"]);
    done.store(true, Ordering::Relaxed);
    server.join().unwrap();
    assert!(!viewer.status.success());
    assert!(denied_writes.load(Ordering::Relaxed) > 0);
    assert!(
        collaborator.status.success(),
        "{}",
        String::from_utf8_lossy(&collaborator.stderr)
    );
    assert!(registered.load(Ordering::Relaxed) > 0);
    assert_eq!(write_refs.load(Ordering::Relaxed), 1);
    assert_eq!(public_gets.load(Ordering::Relaxed), 0);
}

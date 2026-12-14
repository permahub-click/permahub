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
        Arc, Mutex,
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
    private_transport("legacy");
}
#[test]
fn personal_bucket_alias_uses_private_clone_and_push() {
    private_transport("personal");
}
#[test]
fn workspace_bucket_alias_uses_private_clone_and_push() {
    private_transport("workspace");
}
fn private_transport(kind: &str) {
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
    let alias_url = if kind == "workspace" {
        "permahub://team/project/Archive%20%E2%9C%93"
    } else {
        "permahub://member/Archive%20%E2%9C%93"
    };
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
    let cli_source = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../cli/src/index.ts")
        .canonicalize()
        .unwrap();
    let upload_count = home.path().join("upload-count");
    std::fs::write(&upload_count, "0").unwrap();
    // Fixture uploader records every call in isolated HOME and returns a verified fake receipt.
    let bridge = home.path().join("permahub-fixture-cli");
    std::fs::write(&bridge, format!("#!/usr/bin/env bun\nimport {{ main }} from {};\nimport {{ readFileSync, writeFileSync }} from 'node:fs';\nif(process.argv[2] === 'storage-upload') {{ const input = await Bun.stdin.json(); const countPath = {}; writeFileSync(countPath, String(Number(readFileSync(countPath,'utf8'))+1)); console.log(JSON.stringify({{version:1,id:Buffer.from(input.content_sha256,'hex').toString('base64url').slice(0,43),backend:'irys',network:'irys-devnet',verified:true,content_sha256:input.content_sha256}})); }} else {{ await main(); }}\n", serde_json::to_string(&cli_source.to_string_lossy()).unwrap(), serde_json::to_string(&upload_count.to_string_lossy()).unwrap())).unwrap();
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
    let unknown_permit = Arc::new(AtomicBool::new(false));
    let unknown_for_server = unknown_permit.clone();
    let unknown_key = Arc::new(Mutex::new(None::<String>));
    let unknown_key_for_server = unknown_key.clone();
    let canonical_owner = owner.clone();
    let public_for_server = public.clone();
    let admitted_batches = Arc::new(Mutex::new(HashMap::<usize, Vec<Value>>::new()));
    let batches_for_server = admitted_batches.clone();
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
                if path == "/api/v2/git/resolve" {
                    assert_eq!(envelope["action"], "git.resolve");
                    assert_eq!(envelope["payload"]["url"], alias_url);
                    (
                        200,
                        json!({"legacy_owner":canonical_owner,"repo":"repo","bucket_id":"bucket-private","clone_url":alias_url,"legacy_clone_url":format!("permahub://{canonical_owner}/repo"),"authenticated":true}),
                    )
                } else if path == "/api/v2/bucket/git/query" {
                    assert_eq!(envelope["action"], "bucket.git.query");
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
                } else if path.starts_with("/api/v2/bucket/bucket-private/git/push/") {
                    let action = path.rsplit('/').next().unwrap();
                    assert_eq!(envelope["action"], format!("bucket.git.push.{action}"));
                    assert_eq!(
                        envelope["payload"]["repo"].as_str().unwrap_or("repo"),
                        "repo"
                    );
                    if action == "admit" && !allowed.load(Ordering::Relaxed) {
                        denied.fetch_add(1, Ordering::Relaxed);
                        (
                            403,
                            json!({"error":{"code":"FORBIDDEN","message":"Viewer cannot write","retryable":false}}),
                        )
                    } else {
                        match action {
                            "admit" => {
                                if unknown_for_server.load(Ordering::Relaxed) {
                                    let key = envelope["payload"]["idempotency_key"]
                                        .as_str()
                                        .unwrap()
                                        .to_string();
                                    let mut prior = unknown_key_for_server.lock().unwrap();
                                    if let Some(prior) = prior.as_ref() {
                                        assert_eq!(
                                            prior, &key,
                                            "unknown retry must reuse its admitted idempotency key"
                                        );
                                    } else {
                                        *prior = Some(key);
                                    }
                                }
                                let hashes = envelope["payload"]["objects"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(|o| o["git_sha1"].clone())
                                    .collect::<Vec<_>>();
                                let batches = hashes
                                    .chunks(16)
                                    .enumerate()
                                    .map(|(index, shas)| {
                                        batches_for_server
                                            .lock()
                                            .unwrap()
                                            .insert(index, shas.to_vec());
                                        json!({"batch_index":index,"shas":shas,"state":"admitted"})
                                    })
                                    .collect::<Vec<_>>();
                                (
                                    200,
                                    json!({"operation_id":"gitop_fixture","expires_at":1_900_000_000,"batches":batches,"state":"admitted"}),
                                )
                            }
                            "status" => (
                                200,
                                json!({"operation_id":"gitop_fixture","bucket_id":"bucket-private","repo":"repo","state":"uploading"}),
                            ),
                            "permit" => {
                                let index =
                                    envelope["payload"]["batch_index"].as_u64().unwrap() as usize;
                                let state = if unknown_for_server.load(Ordering::Relaxed) {
                                    "outcome_unknown"
                                } else {
                                    "upload_attempted"
                                };
                                (
                                    200,
                                    json!({"operation_id":"gitop_fixture","batch_index":index,"shas":batches_for_server.lock().unwrap().get(&index).unwrap().clone(),"state":state}),
                                )
                            }
                            "register" => {
                                registrations.fetch_add(1, Ordering::Relaxed);
                                (
                                    200,
                                    json!({"operation_id":"gitop_fixture","batch_index":envelope["payload"]["batch_index"],"state":"registered"}),
                                )
                            }
                            "commit" => {
                                ref_writes.fetch_add(1, Ordering::Relaxed);
                                (
                                    200,
                                    json!({"operation_id":"gitop_fixture","state":"committed","receipt":{"operation_id":"gitop_fixture","status":"committed","refs":{},"receipts":[]}}),
                                )
                            }
                            "abort" => (
                                200,
                                json!({"operation_id":"gitop_fixture","state":"failed"}),
                            ),
                            _ => panic!("unexpected push action {action}"),
                        }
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
    let remote_url = if kind == "legacy" {
        format!("permahub://{owner}/repo")
    } else {
        alias_url.to_string()
    };
    let cloned = git(&["clone", &remote_url, "clone"]);
    if !cloned.status.success() {
        done.store(true, Ordering::Relaxed);
        server.join().unwrap();
        panic!("{}", String::from_utf8_lossy(&cloned.stderr));
    }
    assert_eq!(
        std::fs::read(destination.path().join("clone/private.bin")).unwrap(),
        content
    );
    let viewer = git(&["-C", "clone", "push", "origin", "HEAD:refs/heads/denied"]);
    assert_eq!(
        std::fs::read_to_string(&upload_count).unwrap(),
        "0",
        "viewer denial must happen before uploader calls"
    );
    writes_allowed.store(true, Ordering::Relaxed);
    for args in [
        vec!["-C", "clone", "config", "user.name", "Fixture"],
        vec![
            "-C",
            "clone",
            "config",
            "user.email",
            "fixture@example.invalid",
        ],
    ] {
        let configured = git(&args);
        assert!(configured.status.success());
    }
    std::fs::write(
        destination.path().join("clone/new.bin"),
        b"new admitted object",
    )
    .unwrap();
    let _ = git(&["-C", "clone", "add", "new.bin"]);
    let committed = git(&["-C", "clone", "commit", "-m", "Admitted upload"]);
    assert!(
        committed.status.success(),
        "{}",
        String::from_utf8_lossy(&committed.stderr)
    );
    let collaborator = git(&["-C", "clone", "push", "origin", "HEAD:refs/heads/review"]);
    assert!(
        collaborator.status.success(),
        "{}",
        String::from_utf8_lossy(&collaborator.stderr)
    );
    unknown_permit.store(true, Ordering::Relaxed);
    std::fs::write(
        destination.path().join("clone/unknown.bin"),
        b"unknown outcome",
    )
    .unwrap();
    let _ = git(&["-C", "clone", "add", "unknown.bin"]);
    let unknown_commit = git(&["-C", "clone", "commit", "-m", "Unknown upload outcome"]);
    assert!(unknown_commit.status.success());
    let before_unknown = std::fs::read_to_string(&upload_count).unwrap();
    let unknown_push = git(&["-C", "clone", "push", "origin", "HEAD:refs/heads/review"]);
    assert!(!unknown_push.status.success());
    let retry_unknown = git(&["-C", "clone", "push", "origin", "HEAD:refs/heads/review"]);
    assert!(!retry_unknown.status.success());
    assert_eq!(
        std::fs::read_to_string(&upload_count).unwrap(),
        before_unknown,
        "unknown permits must never call the uploader, including retries"
    );
    done.store(true, Ordering::Relaxed);
    server.join().unwrap();
    assert!(!viewer.status.success());
    assert!(denied_writes.load(Ordering::Relaxed) > 0);
    assert!(registered.load(Ordering::Relaxed) > 0);
    assert!(
        std::fs::read_to_string(&upload_count)
            .unwrap()
            .parse::<usize>()
            .unwrap()
            > 0
    );
    assert_eq!(write_refs.load(Ordering::Relaxed), 1);
    assert_eq!(public_gets.load(Ordering::Relaxed), 0);
}

// Exercise the real helper binary across process boundaries. This second fixture
// simulates just the CLI transport, with no sockets, keys or provider SDK.
struct PushFixture(tempfile::TempDir);
impl PushFixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let mut tree = repo.treebuilder(None).unwrap();
        tree.insert("file", repo.blob(b"fixture").unwrap(), 0o100644)
            .unwrap();
        let tree = repo.find_tree(tree.write().unwrap()).unwrap();
        let sig = git2::Signature::now("Fixture", "test@example.invalid").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "fixture", &tree, &[])
            .unwrap();
        std::fs::create_dir(dir.path().join(".permahub")).unwrap();
        std::fs::write(dir.path().join(".permahub/account-local.json"), "{}").unwrap();
        let bridge = dir.path().join("bridge");
        std::fs::write(&bridge, r#"#!/usr/bin/env bun
import {appendFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
const input = await Bun.stdin.json(), {action, payload:p} = input, fault = process.env.FAULT;
const op = 'op_123', meta = {operation_id:op,batch_index:0};
const reply = data => console.log(JSON.stringify(data));
const saved = () => JSON.parse(readFileSync('intent'));
const shas = () => saved().objects.map(o=>o.git_sha1);
const attempted = existsSync('permit');
const registered = existsSync('registered');
const committed = existsSync('committed');
const reconcile = process.argv[2] === 'storage-reconcile';
appendFileSync('events', (action || input.operation || (reconcile ? 'reconcile' : 'upload'))+'\n');
if(reconcile) {
  if(fault !== 'proof') process.exit(1);
  reply({version:1,backend:'irys',network:'irys-devnet',verified:true,id:Buffer.from(input.content_sha256,'hex').toString('base64url'),content_sha256:input.content_sha256});
  process.exit(0);
}
if(process.argv[2] === 'storage-upload') {
  if(fault === 'partial' && existsSync('first')) process.exit(1);
  writeFileSync('first','');
  reply({version:1,backend:'irys',network:'irys-devnet',verified:true,id:Buffer.from(input.content_sha256,'hex').toString('base64url'),content_sha256:input.content_sha256});
} else if(input.operation === 'discover') reply({managed:true,configured:true,bucket_id:'bucket1'});
else if(input.operation === 'read') reply({refs:committed?{'refs/heads/main':saved().updates[0].new}:{}});
else if(action === 'status') reply({operation_id:fault==='wrong-status'?'other':op,repo:'repo',bucket_id:'bucket1',state:committed?'committed':'uploading'});
else if(action === 'admit') {
  if(fault==='denied') reply({admission_rejected:'FORBIDDEN'});
  else {
    if(existsSync('intent') && JSON.stringify(p)!==JSON.stringify(saved())) throw Error('replay changed original intent');
    writeFileSync('intent',JSON.stringify(p));
    reply({operation_id:op,state:committed?'committed':attempted?'uploading':'admitted',batches:[{batch_index:0,shas:shas(),state:registered?'registered':attempted?'upload_attempted':'admitted'}]});
  }
} else if(action === 'permit') {
  writeFileSync('permit','');
  if(fault==='lose-permit') process.exit(1);
  reply({...meta,batch_index:fault==='wrong-permit'?1:0,state:attempted?'outcome_unknown':'upload_attempted',shas:attempted?[]:shas()});
} else if(action === 'register') {
  if(fault==='interrupt') process.exit(1);
  if(fault==='bad-ack') reply({...meta,state:'registering'});
  else {
    writeFileSync('registered',JSON.stringify(p.objects));
    if(fault==='lose-ack') process.exit(1);
    reply({...meta,state:'registered'});
  }
} else if(action === 'commit' && registered) {
  writeFileSync('committed','');
  if(fault==='lose-commit') process.exit(1);
  reply({operation_id:op,state:'committed',receipt:{operation_id:op,status:'committed_projection_pending',receipts:[]}});
} else if(action==='abort') reply({operation_id:op,state:'outcome_unknown'});
else throw Error('unexpected call');
"#).unwrap();
        std::fs::set_permissions(&bridge, std::fs::Permissions::from_mode(0o700)).unwrap();
        Self(dir)
    }
    fn invoke(&self, command: &str, fault: &str) -> String {
        let root = self.0.path();
        let mut child = Command::new(env!("CARGO_BIN_EXE_git-remote-permahub"))
            .current_dir(root)
            .args([
                "origin",
                &format!("permahub://ed25519:{}/repo", "c".repeat(64)),
            ])
            .env("HOME", root)
            .env("XDG_CACHE_HOME", root.join("cache"))
            .env("XDG_CONFIG_HOME", root.join("config"))
            .env("XDG_DATA_HOME", root.join("data"))
            .env("PERMAHUB_API_URL", "http://127.0.0.1:1")
            .env("PERMAHUB_CLI_BIN", root.join("bridge"))
            .env("FAULT", fault)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        writeln!(child.stdin.take().unwrap(), "{command}\n").unwrap();
        let result = child.wait_with_output().unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        String::from_utf8(result.stdout).unwrap()
    }
    fn push(&self, fault: &str) -> String {
        self.invoke("push HEAD:refs/heads/main", fault)
    }
    fn journal(&self) -> std::path::PathBuf {
        self.0.path().join(".git/permahub-push.json")
    }
    fn calls(&self, action: &str) -> usize {
        std::fs::read_to_string(self.0.path().join("events"))
            .unwrap()
            .lines()
            .filter(|x| *x == action)
            .count()
    }
}

#[test]
fn saved_mappings_survive_interruption_rejection_and_invalid_ack() {
    for fault in ["interrupt", "bad-ack", "lose-ack"] {
        let fixture = PushFixture::new();
        assert!(fixture.push(fault).starts_with("error "), "{fault}");
        let pending = std::fs::read(fixture.journal()).unwrap();
        let journal: Value = serde_json::from_slice(&pending).unwrap();
        assert_eq!(journal["mappings"].as_object().unwrap().len(), 3);
        assert!(fixture.push("denied").starts_with("error "));
        assert_eq!(std::fs::read(fixture.journal()).unwrap(), pending);
        assert!(fixture
            .invoke("push HEAD:refs/heads/other", "")
            .starts_with("error "));
        assert_eq!(fixture.calls("admit"), 2);
        assert_eq!(fixture.push(""), "ok refs/heads/main\n\n");
        assert_eq!(fixture.calls("upload"), 3);
        assert_eq!(fixture.calls("commit"), 1);
        let registered: Vec<Value> =
            serde_json::from_slice(&std::fs::read(fixture.0.path().join("registered")).unwrap())
                .unwrap();
        assert_eq!(registered.len(), 3);
        for mapping in registered {
            assert_eq!(
                journal["mappings"][mapping["git_sha1"].as_str().unwrap()],
                mapping
            );
        }
        assert!(!fixture.journal().exists());
    }
}

#[test]
fn unknown_permit_or_incomplete_mapping_never_reuploads() {
    for (fault, calls) in [("lose-permit", 0), ("wrong-permit", 0), ("partial", 2)] {
        let fixture = PushFixture::new();
        assert!(fixture.push(fault).starts_with("error "));
        assert!(fixture.push("").starts_with("error "));
        assert!(fixture.journal().is_file());
        assert_eq!(fixture.calls("upload"), calls, "{fault}");
        assert_eq!(fixture.calls("reconcile"), 1);
        assert_eq!(fixture.calls("abort"), 0);
        assert_eq!(fixture.calls("register"), 0);
        assert_eq!(fixture.calls("commit"), 0);
    }
}

#[test]
fn lost_commit_reply_reconciles_even_if_git_omits_push() {
    for list_only in [true, false] {
        let fixture = PushFixture::new();
        assert!(fixture.push("lose-commit").starts_with("error "));
        assert!(fixture.journal().is_file());
        if list_only {
            fixture.invoke("list for-push", "wrong-status");
            assert!(fixture.journal().is_file());
            fixture.invoke("list for-push", "");
            assert_eq!(fixture.calls("status"), 2);
        } else {
            assert_eq!(fixture.push(""), "ok refs/heads/main\n\n");
        }
        assert_eq!(fixture.calls("upload"), 3);
        assert_eq!(fixture.calls("commit"), 1);
        assert!(!fixture.journal().exists());
    }
}

#[test]
fn concurrent_writer_cannot_overwrite_pending_journal() {
    let fixture = PushFixture::new();
    let lock = std::fs::File::create(fixture.journal().with_extension("lock")).unwrap();
    lock.try_lock().unwrap();
    assert!(fixture.push("").contains("already in progress"));
    assert_eq!(fixture.calls("admit"), 0);
    assert_eq!(fixture.calls("upload"), 0);
    drop(lock);
    assert_eq!(fixture.push(""), "ok refs/heads/main\n\n");
}

#[test]
fn partial_recovery_only_queries_missing_receipts() {
    let fixture = PushFixture::new();
    assert!(fixture.push("partial").starts_with("error "));
    assert_eq!(fixture.push("proof"), "ok refs/heads/main\n\n");
    assert_eq!(fixture.calls("upload"), 2);
    assert_eq!(fixture.calls("reconcile"), 2);
    assert_eq!(fixture.calls("register"), 1);
    assert_eq!(fixture.calls("abort"), 0);
}

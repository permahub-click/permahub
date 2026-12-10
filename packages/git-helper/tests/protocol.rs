use git2::{ObjectType, Repository};
use serde_json::json;
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::TcpListener,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

#[test]
fn protocol_stdout_contains_only_frames() {
    let home = tempfile::tempdir().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_git-remote-permahub"))
        .env("HOME", home.path())
        .env("PERMAHUB_API_URL", "https://api.permahub.click")
        .env_remove("PERMAHUB_ENVIRONMENT")
        .env_remove("PERMAHUB_CLI_BIN")
        .env_remove("PERMAHUB_KEY_FILE")
        .env_remove("PERMAHUB_KEY_PASSPHRASE")
        .args([
            "origin",
            &format!("permahub://ed25519:{}/test", "a".repeat(64)),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(b"capabilities\noption progress false\noption unknown true\n\n")
        .unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(result.status.success());
    assert_eq!(
        String::from_utf8(result.stdout).unwrap(),
        "fetch\npush\noption\n\nok\nunsupported\n"
    );
    assert!(result.stderr.is_empty());
}

#[test]
fn incomplete_alias_reports_supported_clone_formats_before_api_access() {
    let home = tempfile::tempdir().unwrap();
    let result = Command::new(env!("CARGO_BIN_EXE_git-remote-permahub"))
        .env("HOME", home.path())
        // An invalid API would fail if URL parsing did not reject the owner first.
        .env("PERMAHUB_API_URL", "invalid-api-origin")
        .env_remove("PERMAHUB_ENVIRONMENT")
        .env_remove("PERMAHUB_CLI_BIN")
        .env_remove("PERMAHUB_KEY_FILE")
        .env_remove("PERMAHUB_KEY_PASSPHRASE")
        .args(["origin", "permahub://hackonteam/hackonteam"])
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert!(result.stdout.is_empty());
    let diagnostic = String::from_utf8(result.stderr).unwrap();
    assert!(diagnostic.starts_with("permahub: Invalid clone URL:"));
    assert!(diagnostic.contains("permahub://ed25519:<owner-public-key>/<repository>"));
    assert!(diagnostic.contains("permahub://<owner-handle>/<bucket-name>/<repo-name>"));
    assert!(diagnostic
        .contains("permahub://<workspace-handle>/<project-slug>/<bucket-name>/<repo-name>"));
    assert!(diagnostic.contains("clone_url"));
    assert!(diagnostic.contains("permahub bucket repos"));
    assert!(!home.path().join(".permahub").exists());
}

#[test]
fn native_git_clone_is_anonymous_and_preserves_tag_and_symbolic_head() {
    anonymous_clone("legacy");
}
#[test]
fn personal_alias_resolves_before_native_anonymous_clone() {
    anonymous_clone("personal");
}
#[test]
fn workspace_alias_resolves_before_native_anonymous_clone() {
    anonymous_clone("workspace");
}
fn anonymous_clone(kind: &str) {
    let source = tempfile::tempdir().unwrap();
    let repo = Repository::init(source.path()).unwrap();
    let content: Vec<u8> = (0..180_001).map(|i| (i % 251) as u8).collect();
    let blob = repo.blob(&content).unwrap();
    let mut builder = repo.treebuilder(None).unwrap();
    builder.insert("large.bin", blob, 0o100644).unwrap();
    let tree_id = builder.write().unwrap();
    let tree = repo.find_tree(tree_id).unwrap();
    let sig = git2::Signature::now("Test", "test@example.invalid").unwrap();
    let commit = repo
        .commit(
            Some("refs/heads/main"),
            &sig,
            &sig,
            "Initial test fixture",
            &tree,
            &[],
        )
        .unwrap();
    repo.set_head("refs/heads/main").unwrap();
    let tag = repo
        .tag(
            "v1",
            &repo.find_object(commit, None).unwrap(),
            &sig,
            "Annotated release fixture",
            false,
        )
        .unwrap();
    let owner = format!("ed25519:{}", "b".repeat(64));
    let refs = serde_json::to_vec(&json!({"head":"refs/heads/main","refs":{"refs/heads/main":commit.to_string(),"refs/tags/v1":tag.to_string()}})).unwrap();
    let mut objects = HashMap::new();
    let odb = repo.odb().unwrap();
    for id in [blob, tree_id, commit, tag] {
        let o = odb.read(id).unwrap();
        objects.insert(
            format!("/api/v1/bucket/objects/{id}"),
            (o.kind().str().to_string(), o.data().to_vec()),
        );
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    listener.set_nonblocking(true).unwrap();
    let done = Arc::new(AtomicBool::new(false));
    let stop = done.clone();
    let ref_path = format!("/api/v1/bucket/{owner}/repo/refs");
    let alias_path = if kind == "workspace" {
        "team/project/Archive%20%E2%9C%93/repo"
    } else {
        "member/Archive%20%E2%9C%93/repo"
    };
    let clone_url = format!("permahub://{alias_path}");
    let remote = if kind == "legacy" {
        format!("permahub://{owner}/repo")
    } else {
        clone_url.clone()
    };
    let resolver_path = format!("/api/v1/git/resolve/{alias_path}");
    let resolved = serde_json::to_vec(&json!({"legacy_owner":owner,"repo":"repo","bucket_id":"bucket_public","clone_url":clone_url,"legacy_clone_url":format!("permahub://{owner}/repo"),"authenticated":false})).unwrap();
    let resolutions = Arc::new(AtomicUsize::new(0));
    let resolved_requests = resolutions.clone();
    let server = thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            let (mut stream, _) = match listener.accept() {
                Ok(v) => v,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(2));
                    continue;
                }
                Err(e) => panic!("{e}"),
            };
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut buffer = [0u8; 4096];
            loop {
                let n = stream.read(&mut buffer).unwrap();
                if n == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..n]);
                if request.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            let request = String::from_utf8_lossy(&request);
            let path = request.split_whitespace().nth(1).unwrap_or("");
            let (status, kind, body) = if path == resolver_path {
                resolved_requests.fetch_add(1, Ordering::Relaxed);
                (200, "", resolved.clone())
            } else if path == ref_path {
                (200, "", refs.clone())
            } else if let Some((kind, data)) = objects.get(path) {
                (200, kind.as_str(), data.clone())
            } else {
                (404, "", b"not found".to_vec())
            };
            write!(stream, "HTTP/1.1 {status} OK\r\nContent-Length: {}\r\nContent-Type: application/octet-stream\r\nX-Git-Object-Type: {kind}\r\nConnection: close\r\n\r\n", body.len()).unwrap();
            stream.write_all(&body).unwrap();
        }
    });
    let destination = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    let binary = std::path::Path::new(env!("CARGO_BIN_EXE_git-remote-permahub"))
        .parent()
        .unwrap();
    let result = Command::new("git")
        .args(["clone", &remote, "clone"])
        .current_dir(destination.path())
        .env("HOME", home.path())
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("PERMAHUB_API_URL", format!("http://{address}"))
        .env_remove("PERMAHUB_ENVIRONMENT")
        .env_remove("PERMAHUB_CLI_BIN")
        .env_remove("PERMAHUB_KEY_FILE")
        .env_remove("PERMAHUB_KEY_PASSPHRASE")
        .env("GIT_EXEC_PATH", binary)
        .env(
            "PATH",
            format!("{}:{}", binary.display(), std::env::var("PATH").unwrap()),
        )
        .output()
        .unwrap();
    done.store(true, Ordering::Relaxed);
    server.join().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert_eq!(
        resolutions.load(Ordering::Relaxed),
        usize::from(kind != "legacy")
    );
    let cloned = Repository::open(destination.path().join("clone")).unwrap();
    assert_eq!(cloned.head().unwrap().name(), Some("refs/heads/main"));
    let annotated = cloned.find_reference("refs/tags/v1").unwrap();
    assert_eq!(annotated.target(), Some(tag));
    assert_eq!(
        cloned.find_object(tag, None).unwrap().kind(),
        Some(ObjectType::Tag)
    );
    assert_eq!(
        std::fs::read(destination.path().join("clone/large.bin")).unwrap(),
        content
    );
    assert!(!home.path().join(".permahub").exists());
}

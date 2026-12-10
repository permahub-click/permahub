#[cfg(test)]
use anyhow::anyhow;
use anyhow::{bail, ensure, Context, Result};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
#[cfg(test)]
use ed25519_dalek::{Signer, SigningKey};
use git2::{ObjectType, Oid, Repository};
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
#[cfg(test)]
use sha2::Sha384;
use sha2::{Digest, Sha256};
#[cfg(test)]
use std::time::{SystemTime, UNIX_EPOCH};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::{self, BufRead, Read, Write},
    process::{Command, Stdio},
    time::Duration,
};

const DIRECT: usize = 95_000;
const CHUNK: usize = 90_000;
const ZERO: &str = "0000000000000000000000000000000000000000";

#[derive(Debug, Clone, PartialEq)]
struct Remote {
    owner: String,
    repo: String,
}
impl Remote {
    fn parse(url: &str) -> Result<Self> {
        let path = url
            .strip_prefix("permahub://")
            .context("Expected permahub:// URL")?;
        let (owner, repo) = path.split_once('/').context("Expected owner/repository")?;
        ensure!(
            owner.starts_with("ed25519:") && lower_hex(&owner[8..], 64),
            "Invalid owner identity: expected ed25519: followed by 64 lowercase hex characters. \
             Use permahub://ed25519:<owner-public-key>/<repository>, or copy the repository's \
             clone_url from permahub bucket repos."
        );
        ensure!(
            !repo.is_empty()
                && repo.len() <= 63
                && repo
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && !repo.starts_with('-')
                && !repo.ends_with('-'),
            "Invalid repository name"
        );
        Ok(Self {
            owner: owner.into(),
            repo: repo.into(),
        })
    }
    fn target(&self) -> String {
        format!("/api/v1/bucket/{}/{}/refs", self.owner, self.repo)
    }
}
#[derive(Debug, Clone, PartialEq)]
struct AliasRemote {
    url: String,
    path: String,
    repo: String,
}
#[derive(Debug, Clone, PartialEq)]
enum RemoteAddress {
    Legacy(Remote),
    Alias(AliasRemote),
}
impl RemoteAddress {
    fn parse(url: &str) -> Result<Self> {
        ensure!(
            url.encode_utf16().count() <= 2048,
            "Clone URL exceeds maximum length"
        );
        let path = url
            .strip_prefix("permahub://")
            .context("Expected permahub:// URL")?;
        if path.starts_with("ed25519:") {
            return Ok(Self::Legacy(Remote::parse(url)?));
        }
        let parts: Vec<_> = path.split('/').collect();
        ensure!(
            parts.len() == 3 || parts.len() == 4,
            "Invalid clone URL: expected permahub://<owner-handle>/<bucket-name>/<repo-name> \
             or permahub://<workspace-handle>/<project-slug>/<bucket-name>/<repo-name>. \
             Legacy URLs use permahub://ed25519:<owner-public-key>/<repository>; \
             copy clone_url from permahub bucket repos."
        );
        ensure!(slug(parts[0]), "Invalid public handle");
        if parts.len() == 4 {
            ensure!(slug(parts[1]), "Invalid project slug");
        }
        let repo = parts[parts.len() - 1];
        ensure!(slug(repo), "Invalid repository name");
        let bucket = decode_bucket_segment(parts[parts.len() - 2])?;
        let mut canonical: Vec<String> = parts.iter().map(|part| (*part).to_string()).collect();
        canonical[parts.len() - 2] = encode_segment(&bucket);
        let path = canonical.join("/");
        Ok(Self::Alias(AliasRemote {
            url: format!("permahub://{path}"),
            path,
            repo: repo.into(),
        }))
    }
}
fn slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !s.starts_with('-')
        && !s.ends_with('-')
}
fn decode_bucket_segment(segment: &str) -> Result<String> {
    let mut decoded = Vec::with_capacity(segment.len());
    let mut bytes = segment.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let hi = bytes.next().and_then(|b| (b as char).to_digit(16));
            let lo = bytes.next().and_then(|b| (b as char).to_digit(16));
            decoded.push(
                hi.zip(lo)
                    .map(|(hi, lo)| ((hi << 4) | lo) as u8)
                    .context("Invalid bucket URL encoding")?,
            );
        } else {
            ensure!(
                !matches!(byte, b'?' | b'#'),
                "Bucket URL characters must be percent-encoded"
            );
            decoded.push(byte);
        }
    }
    let bucket = String::from_utf8(decoded).context("Invalid bucket UTF-8 encoding")?;
    ensure!(
        !bucket.is_empty()
            && bucket.encode_utf16().count() <= 128
            && bucket != "."
            && bucket != ".."
            && !bucket.contains(['/', '\\'])
            && !bucket.chars().any(char::is_control),
        "Invalid bucket name in clone URL"
    );
    Ok(bucket)
}
fn encode_segment(segment: &str) -> String {
    let mut encoded = String::new();
    for byte in segment.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}
fn lower_hex(s: &str, size: usize) -> bool {
    s.len() == size
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn tx_id(s: &str) -> bool {
    s.len() == 43
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[cfg(test)]
#[derive(Deserialize)]
struct KeyFile {
    version: u8,
    algorithm: String,
    private_key: String,
    public_key: String,
}
#[cfg(test)]
impl KeyFile {
    fn signing_key(&self) -> Result<SigningKey> {
        ensure!(
            self.version == 1
                && self.algorithm == "ed25519"
                && lower_hex(&self.private_key, 64)
                && lower_hex(&self.public_key, 64),
            "Invalid Ed25519 key file"
        );
        let bytes: [u8; 32] = hex::decode(&self.private_key)?
            .try_into()
            .map_err(|_| anyhow!("Invalid key length"))?;
        let key = SigningKey::from_bytes(&bytes);
        ensure!(
            hex::encode(key.verifying_key().as_bytes()) == self.public_key,
            "Key pair does not match"
        );
        Ok(key)
    }
}
#[cfg(test)]
fn envelope(key: &KeyFile, action: &str, target: &str, payload: Value) -> Result<Value> {
    ensure!(
        !action.contains(['\n', '\r']) && !target.contains(['\n', '\r']),
        "Invalid envelope field"
    );
    let hash = hex::encode(Sha256::digest(serde_jcs::to_vec(&payload)?));
    let timestamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let nonce = uuid::Uuid::new_v4().to_string();
    let owner = format!("ed25519:{}", key.public_key);
    let message =
        format!("permahub-v1\n{action}\n{owner}\n{target}\n{timestamp}\n{nonce}\n{hash}\n");
    let signature = hex::encode(key.signing_key()?.sign(message.as_bytes()).to_bytes());
    Ok(
        json!({"owner":owner,"action":action,"target":target,"timestamp":timestamp,"nonce":nonce,"payload":payload,"payload_sha256":hash,"signature":signature}),
    )
}
#[cfg(test)]
fn deep_blob(data: &[u8]) -> Vec<u8> {
    let mut hasher = Sha384::new();
    hasher.update(Sha384::digest(format!("blob{}", data.len()).as_bytes()));
    hasher.update(Sha384::digest(data));
    hasher.finalize().to_vec()
}
#[cfg(test)]
fn deep_list(values: &[&[u8]]) -> Vec<u8> {
    let mut acc = Sha384::digest(format!("list{}", values.len()).as_bytes()).to_vec();
    for value in values {
        let mut h = Sha384::new();
        h.update(&acc);
        h.update(deep_blob(value));
        acc = h.finalize().to_vec();
    }
    acc
}
#[cfg(test)]
fn avro_long(n: usize, out: &mut Vec<u8>) {
    let mut x = (n as u64) << 1;
    while x >= 128 {
        out.push((x as u8 & 127) | 128);
        x >>= 7;
    }
    out.push(x as u8);
}
#[cfg(test)]
fn data_item(
    data: &[u8],
    key: &KeyFile,
    tags: &BTreeMap<String, String>,
) -> Result<(String, Vec<u8>)> {
    ensure!(
        data.len() <= DIRECT && tags.len() <= 128,
        "ANS-104 content or tag limit exceeded"
    );
    let mut encoded = Vec::new();
    if !tags.is_empty() {
        avro_long(tags.len(), &mut encoded);
        for (name, value) in tags {
            avro_long(name.len(), &mut encoded);
            encoded.extend_from_slice(name.as_bytes());
            avro_long(value.len(), &mut encoded);
            encoded.extend_from_slice(value.as_bytes());
        }
        avro_long(0, &mut encoded);
    }
    ensure!(encoded.len() <= 4096, "ANS-104 tags exceed 4096 bytes");
    let signing = key.signing_key()?;
    let owner = signing.verifying_key().to_bytes();
    let message = deep_list(&[b"dataitem", b"1", b"2", &owner, b"", b"", &encoded, data]);
    let signature = signing.sign(&message).to_bytes();
    let id = URL_SAFE_NO_PAD.encode(Sha256::digest(signature));
    let mut raw = Vec::new();
    raw.extend_from_slice(&2u16.to_le_bytes());
    raw.extend_from_slice(&signature);
    raw.extend_from_slice(&owner);
    raw.extend_from_slice(&[0, 0]);
    raw.extend_from_slice(&(tags.len() as u64).to_le_bytes());
    raw.extend_from_slice(&(encoded.len() as u64).to_le_bytes());
    raw.extend_from_slice(&encoded);
    raw.extend_from_slice(data);
    Ok((id, raw))
}
#[derive(Clone, Serialize, Deserialize, Debug)]
struct Mapping {
    git_sha1: String,
    tx_id: String,
    object_type: String,
    size: usize,
    chunked: bool,
    backend: String,
    network: String,
}
#[derive(Serialize, Deserialize)]
struct ChunkEntry {
    tx_id: String,
    size: usize,
    sha256: String,
}
#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    git_sha1: Option<String>,
    total_size: usize,
    content_sha256: String,
    chunks: Vec<ChunkEntry>,
}
fn upload_chunk_set<'a>(
    chunks: impl IntoIterator<Item = &'a [u8]>,
    mut upload: impl FnMut(&[u8]) -> Result<String>,
) -> Result<Vec<ChunkEntry>> {
    let mut locators = HashMap::<String, String>::new();
    chunks
        .into_iter()
        .map(|chunk| {
            let digest = hex::encode(Sha256::digest(chunk));
            let tx_id = if let Some(locator) = locators.get(&digest) {
                locator.clone()
            } else {
                let locator = upload(chunk)?;
                locators.insert(digest.clone(), locator.clone());
                locator
            };
            Ok(ChunkEntry {
                tx_id,
                size: chunk.len(),
                sha256: digest,
            })
        })
        .collect()
}
#[cfg(test)]
fn reconstruct(
    manifest: &Manifest,
    mut get: impl FnMut(&str) -> Result<Vec<u8>>,
) -> Result<Vec<u8>> {
    ensure!(
        manifest.version == 1
            && manifest.total_size > DIRECT
            && manifest.total_size <= 64 * 1024 * 1024
            && manifest.chunks.len() == manifest.total_size.div_ceil(CHUNK)
            && lower_hex(&manifest.content_sha256, 64),
        "Invalid chunk manifest"
    );
    let mut out = Vec::with_capacity(manifest.total_size);
    for chunk in &manifest.chunks {
        ensure!(
            tx_id(&chunk.tx_id)
                && chunk.size == CHUNK.min(manifest.total_size - out.len())
                && lower_hex(&chunk.sha256, 64),
            "Invalid chunk descriptor"
        );
        let data = get(&chunk.tx_id)?;
        ensure!(
            data.len() == chunk.size && hex::encode(Sha256::digest(&data)) == chunk.sha256,
            "Chunk integrity check failed"
        );
        out.extend_from_slice(&data);
    }
    ensure!(
        out.len() == manifest.total_size
            && hex::encode(Sha256::digest(&out)) == manifest.content_sha256,
        "Content integrity check failed"
    );
    Ok(out)
}
struct Api {
    client: Client,
    base: String,
    managed_bucket: Option<String>,
}
fn has_account_binding() -> Result<bool> {
    let Some(home) = std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .or_else(dirs::home_dir)
    else {
        return Ok(false);
    };
    let entries = match std::fs::read_dir(home.join(".permahub")) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.into()),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with("account-") && name.ends_with(".json") {
            return Ok(true);
        }
    }
    Ok(false)
}
// The installed CLI owns encrypted local keys and the native Irys SDK. The
// remote-helper passes content/intent over pipes, never a seed or shell command.
fn cli_helper(command: &str, request: &Value) -> Result<Value> {
    let executable = std::env::var_os("PERMAHUB_CLI_BIN").unwrap_or_else(|| "permahub".into());
    let mut child = Command::new(executable)
        .arg(command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .context("Native Permahub CLI is required; install permahub or set PERMAHUB_CLI_BIN")?;
    child
        .stdin
        .take()
        .context("Missing helper input")?
        .write_all(&serde_json::to_vec(request)?)?;
    let limit =
        if command == "git-auth" && request["operation"] == "read" && request["kind"] == "object" {
            96 * 1024 * 1024
        } else {
            1_000_000
        };
    let mut output = Vec::new();
    child
        .stdout
        .take()
        .context("Missing helper output")?
        .take(limit + 1)
        .read_to_end(&mut output)?;
    if output.len() as u64 > limit {
        let _ = child.kill();
        let _ = child.wait();
        bail!("Native helper response exceeds transport limit");
    }
    ensure!(
        child.wait()?.success(),
        "Native helper failed; no upload/signature is assumed successful"
    );
    serde_json::from_slice(&output).context("Invalid native helper response")
}
impl Api {
    fn new() -> Result<Self> {
        let configured = std::env::var("PERMAHUB_API_URL")
            .unwrap_or_else(|_| "https://api.permahub.click".into());
        let url = reqwest::Url::parse(&configured)?;
        ensure!(
            url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
                && url.path() == "/"
                && (url.scheme() == "https"
                    || url.scheme() == "http"
                        && matches!(
                            url.host_str(),
                            Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
                        )),
            "API must be an HTTPS origin, or HTTP loopback for local development"
        );
        let base = url.as_str().trim_end_matches('/').to_string();
        Ok(Self {
            client: Client::builder()
                .timeout(Duration::from_secs(120))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            base,
            managed_bucket: None,
        })
    }
    fn resolve(&mut self, address: &RemoteAddress) -> Result<Remote> {
        match address {
            RemoteAddress::Legacy(remote) => {
                if has_account_binding()? {
                    let discovered = self.auth_request(remote, "discover", json!({}))?;
                    ensure!(
                        discovered["configured"].is_boolean(),
                        "Invalid account discovery response"
                    );
                    if discovered["configured"] == true && discovered["managed"] == true {
                        self.managed_bucket = Some(Self::bucket_id(&discovered)?);
                    }
                }
                Ok(remote.clone())
            }
            RemoteAddress::Alias(alias) => {
                if has_account_binding()? {
                    let result = cli_helper(
                        "git-auth",
                        &json!({"api":self.base,"operation":"resolve","url":alias.url}),
                    )?;
                    ensure!(
                        result["configured"].is_boolean(),
                        "Invalid account resolution response"
                    );
                    if result["configured"] == true {
                        return self.resolved_alias(alias, &result, true);
                    }
                }
                let result = self.request(&format!("/api/v1/git/resolve/{}", alias.path), None)?;
                self.resolved_alias(alias, &result, false)
            }
        }
    }
    fn bucket_id(result: &Value) -> Result<String> {
        let bucket = result["bucket_id"]
            .as_str()
            .context("Managed repository has no bucket")?;
        ensure!(
            !bucket.is_empty()
                && bucket.len() <= 128
                && bucket.as_bytes()[0].is_ascii_alphanumeric()
                && bucket
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
            "Invalid managed bucket ID"
        );
        Ok(bucket.to_string())
    }
    fn resolved_alias(
        &mut self,
        alias: &AliasRemote,
        result: &Value,
        signed: bool,
    ) -> Result<Remote> {
        let owner = result["legacy_owner"]
            .as_str()
            .context("Resolved repository has no canonical owner")?;
        ensure!(
            result["repo"].as_str() == Some(alias.repo.as_str()),
            "Resolved repository does not match the clone URL"
        );
        let remote = Remote::parse(&format!("permahub://{owner}/{}", alias.repo))?;
        let bucket = Self::bucket_id(result)?;
        let authenticated = result["authenticated"]
            .as_bool()
            .context("Invalid repository resolution authorization")?;
        ensure!(
            signed || !authenticated,
            "Anonymous resolver cannot grant authenticated access"
        );
        self.managed_bucket = authenticated.then_some(bucket);
        Ok(remote)
    }
    fn auth_request(&self, remote: &Remote, operation: &str, mut payload: Value) -> Result<Value> {
        let object = payload
            .as_object_mut()
            .context("Invalid Git bridge request")?;
        object.insert("operation".into(), json!(operation));
        object.insert("api".into(), json!(self.base));
        object.insert("owner".into(), json!(remote.owner));
        object.insert("repo".into(), json!(remote.repo));
        cli_helper("git-auth", &payload)
    }
    fn refs(&self, remote: &Remote) -> Result<Value> {
        if let Some(bucket) = &self.managed_bucket {
            return self.auth_request(remote, "read", json!({"bucket_id":bucket,"kind":"refs"}));
        }
        self.request(&remote.target(), None)
    }
    fn request(&self, path: &str, body: Option<&Value>) -> Result<Value> {
        let url = format!("{}{path}", self.base);
        let response = match body {
            Some(body) => self.client.post(url).json(body).send()?,
            None => self.client.get(url).send()?,
        };
        let status = response.status();
        let data = response.bytes()?;
        ensure!(
            status.is_success(),
            "API request failed ({status}): {}",
            String::from_utf8_lossy(&data)
        );
        Ok(serde_json::from_slice(&data)?)
    }
    fn mutate(&self, remote: &Remote, action: &str, path: &str, payload: Value) -> Result<Value> {
        if self.managed_bucket.is_some() {
            let action = match action {
                "refs" => "refs/update",
                "objects.register" => "objects.register",
                _ => bail!("Unsupported managed Git write"),
            };
            return self.auth_request(remote, "write", json!({"action":action,"payload":payload,"idempotency_key":uuid::Uuid::new_v4().to_string()}));
        }
        let signed = cli_helper(
            "git-sign",
            &json!({"action":action,"target":path,"payload":payload}),
        )?;
        ensure!(
            signed["action"] == action && signed["target"] == path && signed["payload"] == payload,
            "Native signer returned a different intent"
        );
        self.request(path, Some(&signed))
    }
    fn upload(&self, data: &[u8], tags: &BTreeMap<String, String>) -> Result<String> {
        ensure!(
            data.len() <= DIRECT,
            "Native upload chunk exceeds transport bound"
        );
        let digest = hex::encode(Sha256::digest(data));
        let receipt = cli_helper(
            "storage-upload",
            &json!({"version":1,"content_base64":base64::engine::general_purpose::STANDARD.encode(data),"content_sha256":digest,"tags":tags}),
        )?;
        let id = receipt["id"]
            .as_str()
            .context("Native receipt has no transaction ID")?;
        ensure!(
            receipt["version"] == 1
                && receipt["backend"] == "irys"
                && receipt["network"] == "irys-devnet"
                && receipt["verified"] == true
                && receipt["content_sha256"] == digest
                && tx_id(id),
            "Native receipt/network/readback verification mismatch"
        );
        Ok(id.into())
    }
    fn upload_object(&self, sha: Oid, kind: ObjectType, data: &[u8]) -> Result<Mapping> {
        ensure!(
            data.len() <= 64 * 1024 * 1024,
            "Object exceeds reconstruction safety bound"
        );
        let mut tags = BTreeMap::from([
            ("App-Name".into(), "Permahub".into()),
            ("Module".into(), "Bucket".into()),
            ("Git-SHA1".into(), sha.to_string()),
            ("Object-Type".into(), kind.str().into()),
        ]);
        let chunked = data.len() > DIRECT;
        let tx = if !chunked {
            tags.insert("Permahub-Kind".into(), "object".into());
            self.upload(data, &tags)?
        } else {
            ensure!(
                data.len().div_ceil(CHUNK) * 160 + 256 <= DIRECT,
                "Chunk manifest exceeds direct upload limit"
            );
            tags.insert("Permahub-Kind".into(), "chunk".into());
            let chunks = upload_chunk_set(data.chunks(CHUNK), |chunk| self.upload(chunk, &tags))?;
            let manifest = Manifest {
                version: 1,
                git_sha1: Some(sha.to_string()),
                total_size: data.len(),
                content_sha256: hex::encode(Sha256::digest(data)),
                chunks,
            };
            let encoded = serde_jcs::to_vec(&manifest)?;
            tags.insert("Permahub-Kind".into(), "manifest".into());
            tags.insert("Content-Type".into(), "application/json".into());
            self.upload(&encoded, &tags)?
        };
        Ok(Mapping {
            git_sha1: sha.to_string(),
            tx_id: tx,
            object_type: kind.str().into(),
            size: data.len(),
            chunked,
            backend: "irys".into(),
            network: "irys-devnet".into(),
        })
    }
    fn read_object(&self, remote: &Remote, sha: Oid) -> Result<(ObjectType, Vec<u8>)> {
        if let Some(bucket) = &self.managed_bucket {
            let result = self.auth_request(
                remote,
                "read",
                json!({"bucket_id":bucket,"kind":"object","sha":sha.to_string()}),
            )?;
            let mapping = &result["mapping"];
            ensure!(
                mapping["git_sha1"].as_str() == Some(sha.to_string().as_str()),
                "Managed object mapping does not match requested hash"
            );
            let kind = match mapping["object_type"].as_str() {
                Some("commit") => ObjectType::Commit,
                Some("tree") => ObjectType::Tree,
                Some("blob") => ObjectType::Blob,
                Some("tag") => ObjectType::Tag,
                _ => bail!("Invalid managed Git object type"),
            };
            let encoded = result["content_base64"]
                .as_str()
                .context("Managed object has no content")?;
            ensure!(
                encoded.len() <= (64 * 1024 * 1024usize).div_ceil(3) * 4,
                "Managed object exceeds reconstruction bound"
            );
            let data = URL_SAFE_NO_PAD.decode(encoded)?;
            ensure!(
                data.len() <= 64 * 1024 * 1024
                    && mapping["size"].as_u64() == Some(data.len() as u64)
                    && Oid::hash_object(kind, &data)? == sha,
                "Managed Git object integrity check failed"
            );
            return Ok((kind, data));
        }
        let response = self
            .client
            .get(format!("{}/api/v1/bucket/objects/{sha}", self.base))
            .send()?;
        ensure!(
            response.status().is_success(),
            "Object retrieval failed ({})",
            response.status()
        );
        let kind = match response
            .headers()
            .get("X-Git-Object-Type")
            .context("Missing object type")?
            .to_str()?
        {
            "commit" => ObjectType::Commit,
            "tree" => ObjectType::Tree,
            "blob" => ObjectType::Blob,
            "tag" => ObjectType::Tag,
            _ => bail!("Invalid object type"),
        };
        let data = response.bytes()?.to_vec();
        ensure!(
            git2::Oid::hash_object(kind, &data)? == sha,
            "Git object integrity check failed"
        );
        Ok((kind, data))
    }
}
fn children(repo: &Repository, sha: Oid) -> Result<Vec<Oid>> {
    let object = repo.find_object(sha, None)?;
    match object.kind().context("Unknown Git object type")? {
        ObjectType::Commit => {
            let c = object.as_commit().context("Invalid commit")?;
            Ok(std::iter::once(c.tree_id()).chain(c.parent_ids()).collect())
        }
        ObjectType::Tree => Ok(object
            .as_tree()
            .context("Invalid tree")?
            .iter()
            .filter(|e| e.filemode() != 0o160000)
            .map(|e| e.id())
            .collect()),
        ObjectType::Tag => Ok(vec![object.as_tag().context("Invalid tag")?.target_id()]),
        ObjectType::Blob => Ok(vec![]),
        _ => bail!("Unsupported Git object type"),
    }
}
fn closure(repo: &Repository, roots: &[Oid]) -> Result<Vec<Oid>> {
    let mut seen = HashSet::new();
    let mut queue = roots.to_vec();
    let mut objects = Vec::new();
    while let Some(sha) = queue.pop() {
        if !seen.insert(sha) {
            continue;
        }
        queue.extend(children(repo, sha)?);
        objects.push(sha);
    }
    Ok(objects)
}
fn fetch_objects(api: &Api, remote: &Remote, repo: &Repository, roots: &[Oid]) -> Result<()> {
    let odb = repo.odb()?;
    let mut queue = roots.to_vec();
    let mut seen = HashSet::new();
    while let Some(sha) = queue.pop() {
        if !seen.insert(sha) {
            continue;
        }
        if !odb.exists(sha) {
            let (kind, data) = api.read_object(remote, sha)?;
            ensure!(
                odb.write(kind, &data)? == sha,
                "Written Git object hash mismatch"
            );
        }
        queue.extend(children(repo, sha)?);
    }
    Ok(())
}
fn push(api: &Api, remote: &Remote, specs: &[String]) -> Result<()> {
    let repo = Repository::open_from_env()?;
    if api.managed_bucket.is_none() {
        let identity = cli_helper("git-identity", &json!({}))?;
        ensure!(
            identity["owner"].as_str() == Some(remote.owner.as_str()),
            "Signing key does not own this repository"
        );
    }
    let snapshot = api.refs(remote)?;
    let refs = snapshot["refs"]
        .as_object()
        .context("Invalid ref listing")?;
    let mut roots = Vec::new();
    let mut updates = Vec::new();
    for spec in specs {
        let (force, spec) = spec
            .strip_prefix('+')
            .map(|s| (true, s))
            .unwrap_or((false, spec.as_str()));
        let (src, dst) = spec
            .split_once(':')
            .context("Push requires source:destination")?;
        ensure!(
            dst.starts_with("refs/heads/") || dst.starts_with("refs/tags/"),
            "Invalid push destination"
        );
        ensure!(git2::Reference::is_valid_name(dst), "Invalid ref name");
        let new = if src.is_empty() {
            ZERO.to_string()
        } else {
            let oid = repo.revparse_single(src)?.id();
            roots.push(oid);
            oid.to_string()
        };
        updates.push(json!({"name":dst,"old":refs.get(dst).and_then(Value::as_str).unwrap_or(ZERO),"new":new,"force":force}));
    }
    let objects = closure(&repo, &roots)?;
    let mut existing = HashSet::new();
    if api.managed_bucket.is_none() {
        for batch in objects.chunks(256) {
            let response = api.request(
                "/api/v1/bucket/objects/lookup",
                Some(&json!({"shas":batch.iter().map(ToString::to_string).collect::<Vec<_>>()})),
            )?;
            if let Some(map) = response["objects"].as_object() {
                existing.extend(map.keys().cloned());
            }
        }
    }
    let missing: Vec<_> = objects
        .into_iter()
        .filter(|sha| !existing.contains(&sha.to_string()))
        .collect();
    if !missing.is_empty() {
        let odb = repo.odb()?;
        let mut batch = Vec::new();
        for (i, sha) in missing.iter().enumerate() {
            eprintln!("Uploading Git object {}/{}: {sha}", i + 1, missing.len());
            let object = odb.read(*sha)?;
            batch.push(api.upload_object(*sha, object.kind(), object.data())?);
            if batch.len() == 16 || i + 1 == missing.len() {
                api.mutate(
                    remote,
                    "objects.register",
                    "/api/v1/bucket/objects/register",
                    json!({"objects":batch}),
                )?;
                batch.clear();
            }
        }
    }
    let head = repo.head().ok().and_then(|h| h.name().map(str::to_string));
    let mut payload = json!({"updates":updates});
    if let Some(head) = head {
        if head.starts_with("refs/heads/") {
            payload["head"] = json!(head);
        }
    }
    api.mutate(remote, "refs", &remote.target(), payload)?;
    Ok(())
}
fn read_batch(input: &mut impl BufRead, first: String, prefix: &str) -> Result<Vec<String>> {
    let mut batch = vec![first
        .strip_prefix(prefix)
        .context("Invalid protocol batch")?
        .to_string()];
    loop {
        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            bail!("Unexpected EOF inside protocol batch");
        }
        let line = line.trim_end_matches(['\n', '\r']);
        if line.is_empty() {
            break;
        }
        batch.push(
            line.strip_prefix(prefix)
                .context("Mixed protocol batch")?
                .to_string(),
        );
    }
    Ok(batch)
}
fn run() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let address = RemoteAddress::parse(
        args.get(2)
            .or(args.get(1))
            .context("Usage: git-remote-permahub <name> <url>")?,
    )?;
    let mut api = Api::new()?;
    let mut remote = None;
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    loop {
        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            break;
        }
        let line = line.trim_end_matches(['\n', '\r']).to_string();
        if line.is_empty() {
            break;
        }
        match line.as_str() {
            "capabilities" => {
                writeln!(output, "fetch\npush\noption\n")?;
            }
            "list" | "list for-push" => {
                if remote.is_none() {
                    remote = Some(api.resolve(&address)?);
                }
                let remote = remote.as_ref().unwrap();
                let snapshot = api.refs(remote)?;
                let refs = snapshot["refs"]
                    .as_object()
                    .context("Invalid ref response")?;
                for (name, sha) in refs {
                    ensure!(
                        sha.as_str().is_some_and(|s| lower_hex(s, 40))
                            && git2::Reference::is_valid_name(name),
                        "Invalid remote ref"
                    );
                }
                if let Some(head) = snapshot["head"].as_str() {
                    if refs.contains_key(head) {
                        writeln!(output, "@{head} HEAD")?;
                    }
                }
                for (name, sha) in refs {
                    let sha = sha.as_str().context("Invalid ref SHA")?;
                    ensure!(
                        lower_hex(sha, 40) && git2::Reference::is_valid_name(name),
                        "Invalid remote ref"
                    );
                    writeln!(output, "{sha} {name}")?;
                }
                writeln!(output)?;
            }
            _ if line.starts_with("option ") => {
                let option = line.split_whitespace().nth(1).unwrap_or("");
                if ["verbosity", "progress", "cloning"].contains(&option) {
                    writeln!(output, "ok")?;
                } else {
                    writeln!(output, "unsupported")?;
                }
            }
            _ if line.starts_with("fetch ") => {
                if remote.is_none() {
                    remote = Some(api.resolve(&address)?);
                }
                let remote = remote.as_ref().unwrap();
                let batch = read_batch(&mut input, line, "fetch ")?;
                let roots: Result<Vec<Oid>> = batch
                    .iter()
                    .map(|line| {
                        Ok(Oid::from_str(
                            line.split_whitespace()
                                .next()
                                .context("Missing fetch SHA")?,
                        )?)
                    })
                    .collect();
                fetch_objects(&api, remote, &Repository::open_from_env()?, &roots?)?;
                writeln!(output)?;
            }
            _ if line.starts_with("push ") => {
                if remote.is_none() {
                    remote = Some(api.resolve(&address)?);
                }
                let remote = remote.as_ref().unwrap();
                let batch = read_batch(&mut input, line, "push ")?;
                for spec in &batch {
                    let dst = spec.split_once(':').map(|(_, dst)| dst).unwrap_or(spec);
                    ensure!(
                        git2::Reference::is_valid_name(dst),
                        "Invalid protocol destination ref"
                    );
                }
                let result = push(&api, remote, &batch);
                for spec in &batch {
                    let dst = spec.split_once(':').map(|(_, dst)| dst).unwrap_or(spec);
                    match &result {
                        Ok(()) => writeln!(output, "ok {dst}")?,
                        Err(error) => writeln!(
                            output,
                            "error {dst} {}",
                            error.to_string().replace(['\n', '\r'], " ")
                        )?,
                    }
                }
                if let Err(error) = result {
                    eprintln!("Push failed: {error:#}");
                }
                writeln!(output)?;
            }
            _ => bail!("Unsupported Git remote-helper command: {line}"),
        }
        output.flush()?;
    }
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        eprintln!("permahub: {error:#}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn key() -> KeyFile {
        let k = SigningKey::from_bytes(&[7; 32]);
        KeyFile {
            version: 1,
            algorithm: "ed25519".into(),
            private_key: hex::encode(k.to_bytes()),
            public_key: hex::encode(k.verifying_key().as_bytes()),
        }
    }
    #[test]
    fn custom_url_preserves_colon() {
        let owner = format!("ed25519:{}", "a".repeat(64));
        assert_eq!(
            Remote::parse(&format!("permahub://{owner}/repo"))
                .unwrap()
                .owner,
            owner
        );
        assert!(Remote::parse("permahub://ed25519:123/repo").is_err());
        assert!(Remote::parse(&format!("permahub://{owner}/a/b")).is_err());
    }
    #[test]
    fn ans104_signature_and_layout() {
        use ed25519_dalek::{Signature, Verifier};
        let key = key();
        let tags = BTreeMap::from([("App-Name".into(), "Permahub".into())]);
        let (id, raw) = data_item(b"hello", &key, &tags).unwrap();
        assert_eq!(id, "XjLUVHjdLE7adZedkcj0s17u8tDEd0FovjShqXGWSnc");
        assert_eq!(&raw[..2], &[2, 0]);
        assert_eq!(id, URL_SAFE_NO_PAD.encode(Sha256::digest(&raw[2..66])));
        assert_eq!(&raw[98..100], &[0, 0]);
        let len = u64::from_le_bytes(raw[108..116].try_into().unwrap()) as usize;
        let message = deep_list(&[
            b"dataitem",
            b"1",
            b"2",
            &raw[66..98],
            b"",
            b"",
            &raw[116..116 + len],
            b"hello",
        ]);
        key.signing_key()
            .unwrap()
            .verifying_key()
            .verify(&message, &Signature::from_slice(&raw[2..66]).unwrap())
            .unwrap();
        assert!(data_item(&vec![0; DIRECT + 1], &key, &tags).is_err());
    }
    #[test]
    fn chunk_integrity_and_boundaries() {
        for size in [95_001, 180_000, 180_001] {
            let data: Vec<u8> = (0..size).map(|i| (i % 251) as u8).collect();
            let mut store = HashMap::new();
            let chunks = data
                .chunks(CHUNK)
                .enumerate()
                .map(|(i, c)| {
                    let id = URL_SAFE_NO_PAD.encode(Sha256::digest(i.to_string()));
                    store.insert(id.clone(), c.to_vec());
                    ChunkEntry {
                        tx_id: id,
                        size: c.len(),
                        sha256: hex::encode(Sha256::digest(c)),
                    }
                })
                .collect();
            let m = Manifest {
                version: 1,
                git_sha1: None,
                total_size: size,
                content_sha256: hex::encode(Sha256::digest(&data)),
                chunks,
            };
            assert_eq!(reconstruct(&m, |id| Ok(store[id].clone())).unwrap(), data);
            assert!(reconstruct(&m, |_| Ok(vec![0])).is_err());
        }
    }
    #[test]
    fn repeated_chunks_upload_once_and_keep_each_manifest_position() {
        let repeated = vec![7u8; CHUNK];
        let chunks = vec![repeated.as_slice(), repeated.as_slice()];
        let mut uploads = 0;
        let entries = upload_chunk_set(chunks, |_| {
            uploads += 1;
            Ok("verified-locator".to_string())
        })
        .unwrap();
        assert_eq!(uploads, 1);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].tx_id, entries[1].tx_id);
        assert_eq!(entries[0].sha256, entries[1].sha256);
        assert_eq!(entries[0].size, CHUNK);
    }
    #[test]
    fn protocol_batches_and_options() {
        let mut input = io::Cursor::new("push :refs/heads/old\n\n");
        let result = read_batch(&mut input, "push +HEAD:refs/heads/main".into(), "push ").unwrap();
        assert_eq!(result, vec!["+HEAD:refs/heads/main", ":refs/heads/old"]);
    }
    #[test]
    fn canonical_auth_signature() {
        use ed25519_dalek::{Signature, Verifier};
        let k = key();
        let e = envelope(&k, "refs", "/api/v1/test", json!({"z":1,"a":"hello"})).unwrap();
        assert_eq!(
            e["payload_sha256"],
            hex::encode(Sha256::digest(b"{\"a\":\"hello\",\"z\":1}"))
        );
        let message = format!(
            "permahub-v1\nrefs\n{}\n/api/v1/test\n{}\n{}\n{}\n",
            e["owner"].as_str().unwrap(),
            e["timestamp"],
            e["nonce"].as_str().unwrap(),
            e["payload_sha256"].as_str().unwrap()
        );
        k.signing_key()
            .unwrap()
            .verifying_key()
            .verify(
                message.as_bytes(),
                &Signature::from_slice(&hex::decode(e["signature"].as_str().unwrap()).unwrap())
                    .unwrap(),
            )
            .unwrap();
    }
    #[test]
    fn closure_preserves_annotated_tags() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let blob = repo.blob(b"text").unwrap();
        let mut builder = repo.treebuilder(None).unwrap();
        builder.insert("file.txt", blob, 0o100644).unwrap();
        let tree_id = builder.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig = git2::Signature::now("Test", "test@example.invalid").unwrap();
        let commit = repo
            .commit(Some("HEAD"), &sig, &sig, "Initial", &tree, &[])
            .unwrap();
        let tag = repo
            .tag(
                "v1",
                &repo.find_object(commit, None).unwrap(),
                &sig,
                "Release",
                false,
            )
            .unwrap();
        let objects = closure(&repo, &[tag]).unwrap();
        assert_eq!(objects.len(), 4);
        assert!(
            objects.contains(&tag)
                && objects.contains(&commit)
                && objects.contains(&tree_id)
                && objects.contains(&blob)
        );
    }
}

---
title: "Connect your workspace"
description: "Connect your identity, choose a workspace, and create your first project."
section: "Getting started"
order: 2
legacyAnchor: "dashboard"
---

## 1. Load your identity

1. Choose **Open workspace** in the header, or **Menu → Open workspace** on a small screen. In the workspace, choose **Connect workspace** if the connection panel is closed.
2. Select **Choose identity file** or **Load signing key** in the header.
3. Choose `~/.permahub/key.json`, or the encrypted identity copy you explicitly selected for CLI use. Your file picker may hide the `.permahub` folder; use its hidden-files option or enter the path directly.
4. Enter the encrypted key passphrase, then select **Load selected key**. Leave the passphrase field empty only for a legacy plaintext key.

## 2. Choose the matching API environment

In **Account and workspace → Advanced connection settings**, check **API signing environment**. It must match the API installation you are using: **Local**, **Sandbox**, or **Production control plane**. Use the value provided for that installation; a production-looking hostname does not establish the signing environment. Selecting Production does not enable Mainnet compute.

## 3. Claim a new account or connect an existing one

**First time with this identity:** expand **Set up this identity for the first time**, enter a name for your first workspace, and select **Sign account claim**. This proves key ownership and creates the account and first workspace. You do not need an existing public repository.

**Already claimed:** select **Connect account**. For the original claiming key, the dashboard fills Account ID as `acct_` plus your public-key hex, and Key ID as `key_` plus that hex. For a key added later, use the existing account’s assigned IDs instead of these defaults.

**Expected result:** a connected-account message appears and the **Workspace** and **Project** selectors become available. Keep a record of your Account ID for later connection or recovery.

## 4. Create a project for the product you need

1. Select your workspace, then choose **Create project** from the overview.
2. Choose **Store files & Git**, **Publish a website**, **Run a Preview**, or **Version an application**.
3. Choose a matching project or create one using **New project slug**. Use lowercase letters, numbers, and internal hyphens, up to 63 characters; start and end with a letter or number. For example, `my-first-site`.
4. Enter a **Resource name**, review **What happens next**, and select **Create metadata**.
5. Open the matching product page to inspect your new Bucket, Site, Fullstack service, or AppForge application.

The guided flow creates the project and resource metadata in separate signed steps. It does not publish a website or start a service. If a step is blocked, read the capability explanation before proceeding. Advanced project-only creation remains under **Account and workspace → Create workspace or project**.

## Point the CLI at the same installation

The CLI defaults to `https://api.permahub.click`. If you use a beta or another installation, set `PERMAHUB_API_URL` to the API origin provided by its operator, not the dashboard URL. Replace the placeholder before running:

```bash
export PERMAHUB_API_URL="https://YOUR_API_HOST"
```

Signed account and product CLI commands also require `--environment local`, `--environment sandbox`, or `--environment production` to match that API. For the public test beta, use `sandbox`. This setting binds the signature to an installation; it does not enable provider services. Do not assume loading a key in the dashboard configures your terminal.

## Browse public records without signing in

On Bucket or Static Sites, expand **Explore legacy public owner records**, enter a full `ed25519:…` address, and select **Explore owner**. No private key is needed for public reads. Exploring an owner does not connect their account or authorize changes.

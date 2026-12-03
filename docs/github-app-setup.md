# GitHub App Setup for Protected Branch Pushes

This document explains how to set up a GitHub App that can push to the protected `main` branch for scheduled data workflows.

## Problem

The repository has branch protection on `main` requiring 7 status checks to pass. Scheduled workflows (`scrape.yml`, `track_1g.yml`, `track_permits.yml`, `timelines.yml`) need to commit and push data updates directly to `main`, but `GITHUB_TOKEN` pushes are blocked by branch protection.

## Solution

Create a GitHub App with "Bypass branch protection" permission and use its installation token for git pushes in scheduled workflows.

## Setup Steps

### 1. Create the GitHub App

1. Go to **GitHub Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**
2. Fill in:
   - **GitHub App name**: `Irish Visa Tracker Data Writer` (or similar)
   - **Homepage URL**: `https://github.com/parth-soni-10/Irish-Visa-Tracker`
   - **Webhook**: Uncheck "Active" (not needed)
3. **Permissions** → **Repository permissions**:
   - **Contents**: `Read & write`
   - **Actions**: `Read` (optional, for workflow dispatch)
4. **Permissions** → **Account permissions**: None needed
5. **Where can this GitHub App be installed?**: `Only on this account`
6. **Create GitHub App**

### 2. Enable Branch Protection Bypass

1. After creating the app, go to the app's settings page
2. Scroll to **"Branch protection bypass"** section
3. Check **Allow this GitHub App to request bypass of branch protection rules**
4. Save changes

### 3. Install the App on the Repository

1. In the app settings, click **Install App** in the left sidebar
2. Select the `parth-soni-10/Irish-Visa-Tracker` repository
3. Click **Install**

### 4. Get the App ID and Installation ID

1. In the app settings, note the **App ID** (top of page)
3. Go to the installation page (after installing), the URL will be like:
   `https://github.com/settings/installations/12345678`
4. The number at the end (`12345678`) is the **Installation ID** (optional - the action auto-discovers it)

### 5. Generate a Private Key

1. In the app settings, scroll to **Private keys**
2. Click **Generate a private key**
3. Save the downloaded `.pem` file securely

### 6. Add Secrets to Repository

Go to **Repository Settings** → **Secrets and variables** → **Actions** → **New repository secret**:

| Secret Name | Value |
|-------------|-------|
| `DATA_WRITER_APP_ID` | The App ID from step 4 |
| `DATA_WRITER_PRIVATE_KEY` | The full contents of the `.pem` file (including `-----BEGIN RSA PRIVATE KEY-----` and `-----END RSA PRIVATE KEY-----`) |
| `DATA_WRITER_TOKEN` | (Optional) A fallback classic PAT with `repo` scope, if you don't use the App for some workflows |

### 7. Verify the Setup

After adding secrets, trigger a manual run of `scrape.yml` workflow with `confirm: run`. Check the workflow logs for:
- "Get GitHub App token for protected branch push" step succeeds
- "Commit updated data and derived pages" step uses the token and pushes successfully

## How It Works

1. The workflow uses `actions/checkout` with `token: ${{ secrets.DATA_WRITER_TOKEN || github.token }}` to ensure the checkout has write permissions
2. A custom composite action (`.github/actions/get-app-token`) uses `tibdex/github-app-token@2.1.0` to generate a short-lived installation token from the GitHub App credentials
3. The commit step uses `GIT_PUSH_TOKEN` environment variable (priority: App token → DATA_WRITER_TOKEN → GITHUB_TOKEN) for the `git push` command
4. The push URL includes the token: `https://x-access-token:${GIT_PUSH_TOKEN}@github.com/${{ github.repository }}.git`

## Fallback Behavior

If the GitHub App secrets are not configured (`DATA_WRITER_APP_ID` is empty), the workflow gracefully falls back to:
1. `DATA_WRITER_TOKEN` (classic PAT secret)
2. `GITHUB_TOKEN` (default, will be blocked by branch protection)

This allows the workflows to work during transition and in forks without the App configured.

## Testing

1. Create a test branch and push a small change
2. Verify branch protection works (push rejected without status checks)
3. Run a scheduled workflow manually (e.g., `track_1g.yml` with workflow_dispatch)
4. Verify the push succeeds using the GitHub App token

## Security Notes

- The GitHub App only has `Contents: Read & write` on the single repository
- The private key is stored as a GitHub secret (encrypted at rest)
- Installation tokens expire after 1 hour
- The App cannot access other repositories or organization data
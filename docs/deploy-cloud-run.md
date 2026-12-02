# Deploying NecroLegacy for free

| Part | Service | Free allowance used |
|---|---|---|
| Web app | Render static site (`render.yaml`) | Free static hosting on a CDN |
| API | Google Cloud Run, request-based billing | 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests a month |
| Postgres + pgvector | Neon Free | 1 GB storage, 100 compute-hours a month, wakes on its own after idling |
| Redis cache | Upstash Free | 256 MB, 500,000 commands a month |
| LLM | AxForge Free, through `LLM_PROVIDER=openai_compatible` (or Amazon Bedrock, see "Using Amazon Bedrock") | 3 million tokens every 30 days, shared across models; up to 8 calls at once |
| Embeddings | Built-in local `hash` provider | No external service |

Free-tier figures change; check each provider's pricing page before relying on them. Google Cloud needs a billing
account (a card) even when usage stays inside the free tier. The other services need no card.

## Why these settings

- **One API instance** (`--max-instances 1`). Live sessions are held in memory, so a second instance would not
  see them. Finished results are cached in Redis, so a repeated upload or preset replays instantly even after the
  instance restarts.
- **Request-based billing** (`--cpu-throttling`). Cloud Run gives the instance CPU only while a request is open and
  charges nothing while idle. The browser and the Kiro MCP server both keep the session's event stream open while
  a pipeline runs, so the pipeline always has CPU. Instance-based billing would charge every idle minute: an uptime
  pinger or crawler keeping the instance awake would cost about $50 a month.
- **Scale to zero** (`--min-instances 0`). The first request after a quiet period waits for a cold start of
  several seconds. Do not point an uptime monitor at the API; it buys nothing here and keeps the instance awake.
- **2 GiB memory**. One process peaks at about 1.1 GB running all three presets, and the worker pool adds two
  processes.
- **Client IP** (`CLIENT_IP_HEADER=x-forwarded-for`). The rate limiter uses the last entry, which Cloud Run appends
  after anything a caller sends. This behaviour is observed, not formally documented by Google.

## 1. Data services and the LLM key

1. **Neon**: the repo is linked to project `necrolegacy` (`crimson-band-09568351`, AWS US East 2) through `neon.ts`
   and the git-ignored `.neon` file. `neon login` then `neon deploy` writes `.env.local` with `DATABASE_URL` (pooled)
   and `DATABASE_URL_UNPOOLED` (direct). The API needs the **direct** one: its startup runs `CREATE EXTENSION`, a
   session-level statement, and it keeps its own small connection pool. The API enables `vector` on first start.
2. **Upstash**: create a Redis database in a region near `us-central1` and copy its `rediss://` URL.
3. **AxForge**: create an API key at <https://axforge.ai> (no card). `deploy-api` uses `qwen3.8-flash-next` as the
   primary and `qwen3.8-27b` as the fallback. Both answer without thinking by default. Text calls keep the normal
   primary-then-fallback routing with a 30-second limit each. A scan OCR is unsure about gets one attempt of up to
   50 seconds on the first model that reads images (the primary here): reading the manifest took over 30 seconds on
   both models, and two 50-second attempts would not fit the vision step's 120-second budget. AxForge rejects unknown request fields with a 400, so leave `LLM_*_REASONING_EFFORT` unset. Do not pick
   `glm-5.3-flash`: it always thinks, sometimes for minutes. Prompts and replies are not stored, logged or used for
   training (hosted in Stockholm). The model list is public at `https://api.axforge.ai/v1/public/models`.
   Image calls cap replies at 2,560 tokens and ask for minified JSON. A 429 or 503 with a `retry-after` of 10 s or
   less is retried once on the same model, and every 429 or 413 is logged as `llm rate limited: host=… status=…`
   with whatever limit details the provider returns. We moved off Groq in November 2026 because its free tier
   (8,000 tokens a minute, 200,000 a day) refused image calls for most of a day of testing.

## 2. Google Cloud (one time)

```sh
PROJECT_ID=your-project-id
REGION=us-central1            # a Tier 1 region, where the free tier and lowest prices apply
REPO=timothylee58/NecroLegacy
gcloud config set project "$PROJECT_ID"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com

# Image registry; keep only the two newest images to stay inside the 0.5 GB free storage.
gcloud artifacts repositories create necrolegacy --repository-format=docker --location="$REGION"
cat > /tmp/cleanup.json <<'EOF'
[
  {"name": "keep-newest", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 2}},
  {"name": "delete-old", "action": {"type": "Delete"}, "condition": {"olderThan": "1d"}}
]
EOF
gcloud artifacts repositories set-cleanup-policies necrolegacy --location="$REGION" --policy=/tmp/cleanup.json

# Secrets. `read -rs` keeps each value out of the terminal and shell history; printf stores it without a
# trailing newline (a newline at the end of a URL breaks the connection).
# The Neon string comes straight from .env.local (written by `neon deploy`), so it is never pasted or shown.
sed -n 's/^DATABASE_URL_UNPOOLED=//p' .env.local | tr -d '"\n' | gcloud secrets create necro-db-url --data-file=-
read -rs "REDIS_URL?Upstash rediss:// URL: " && echo
printf '%s' "$REDIS_URL" | gcloud secrets create necro-redis-url --data-file=-
read -rs "LLM_KEY?AxForge API key: " && echo
printf '%s' "$LLM_KEY" | gcloud secrets create necro-llm-key --data-file=-
unset DB_URL REDIS_URL LLM_KEY
# If a secret already exists (or a value was wrong), add a new version instead of creating it; deploys read
# `latest`. For example, from the repo root:
#   sed -n 's/^DATABASE_URL_UNPOOLED=//p' .env.local | tr -d '"\n' | gcloud secrets versions add necro-db-url --data-file=- --project "$PROJECT_ID"

# Runtime identity: may only read those secrets.
gcloud iam service-accounts create necro-api --display-name="NecroLegacy API runtime"
RUNTIME_SA="necro-api@$PROJECT_ID.iam.gserviceaccount.com"
for s in necro-db-url necro-redis-url necro-llm-key; do
  gcloud secrets add-iam-policy-binding "$s" --member="serviceAccount:$RUNTIME_SA" \
    --role=roles/secretmanager.secretAccessor
done

# Deploy identity for GitHub Actions, reached through Workload Identity Federation (no key files).
gcloud iam service-accounts create necro-deployer --display-name="NecroLegacy GitHub deployer"
DEPLOY_SA="necro-deployer@$PROJECT_ID.iam.gserviceaccount.com"
gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$DEPLOY_SA" --role=roles/run.admin
gcloud artifacts repositories add-iam-policy-binding necrolegacy --location="$REGION" \
  --member="serviceAccount:$DEPLOY_SA" --role=roles/artifactregistry.writer
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --member="serviceAccount:$DEPLOY_SA" --role=roles/iam.serviceAccountUser

gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc github --location=global --workload-identity-pool=github \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition="assertion.repository=='$REPO'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"
```

Then add a budget alert in the console under **Billing > Budgets & alerts**, for example $5 with emails at 50% and
100%. Budgets are free, but they only alert; they never stop spending.

## 3. GitHub repository variables

```sh
gh variable set GCP_PROJECT_ID --body "$PROJECT_ID"
gh variable set GCP_REGION --body "$REGION"
gh variable set GCP_WIF_PROVIDER --body "projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github"
gh variable set GCP_DEPLOY_SA --body "$DEPLOY_SA"
gh variable set GCP_RUNTIME_SA --body "$RUNTIME_SA"
gh variable set WEB_ORIGIN --body "https://necrolegacy-web.onrender.com"   # the Render URL from step 5
```

Optional overrides: `LLM_BASE_URL` (default `https://api.axforge.ai/v1`), `LLM_PRIMARY_MODEL` (default
`qwen3.8-flash-next`), `LLM_PRIMARY_VISION` (default `true`), `LLM_FALLBACK_MODEL` (default `qwen3.8-27b`) and
`LLM_PRIMARY_REASONING_EFFORT` / `LLM_FALLBACK_REASONING_EFFORT` (default unset). For a text-only primary such as
Groq's `openai/gpt-oss-120b`, set `LLM_PRIMARY_VISION=false` so images go straight to the fallback. None of these
are secrets; secrets stay in Secret Manager.

## 4. Deploy the API

Run **Actions > deploy-api > Run workflow**. After that, every push to `main` that passes CI redeploys
automatically. The API URL is `https://necrolegacy-api-$PROJECT_NUMBER.$REGION.run.app`.

## 5. Deploy the web app

In Render, choose **New > Blueprint**, pick the repository, and enter that API URL as `NEXT_PUBLIC_API_URL`. If
Render gives the site a different URL from the one in `WEB_ORIGIN`, update the variable and run `deploy-api` again.

## Costs

Measured on the presets: one LLM call per text autopsy (about 1,000 input tokens, 1,000 to 3,000 output tokens,
capped at 4,096), about 1.1 GB peak memory, about 2 KB of Postgres per record (deleted after 24 hours) and a
handful of Redis commands.

| Item | Per autopsy | Free capacity a month | After the free tier |
|---|---|---|---|
| Cloud Run (1 vCPU, 2 GiB, about 10 s with the stream open) | about 10 vCPU-s and 20 GiB-s | about 18,000 autopsies | about $0.0003 per autopsy; continuous use is about $0.10 an hour |
| AxForge `qwen3.8-flash-next` | 2,000 to 4,000 tokens; a scan adds about 1,500 to 4,000 | about 750 to 1,500 autopsies a month | paid from a prepaid balance; with no balance, calls fail with 402 and nothing is charged |
| Neon | about 1 MB for a preset, kept 24 hours | 1 GB at once | paid plans from $0.106 per compute-hour |
| Upstash | about 10 commands | about 50,000 autopsies | $0.20 per 100,000 commands |
| Artifact Registry | none | 0.5 GB (two images) | $0.10 per GB-month |
| Render static site | none | free | — |

When the LLM allowance runs out, autopsies still finish: the deterministic and ML findings are unaffected and the
LLM explanations are marked skipped. Scanned images do not depend on the LLM for a readable result: when the first
tesseract pass is unsure, each cell is read again at 0.6x and 0.5x and keeps its most confident read, because
shrinking fuses dot-matrix dots into strokes. The faded dot-matrix preset goes from a mean confidence of 0.35 to
0.86 this way, so it no longer calls the vision model at all; its smudged, torn and faded cells stay low-confidence
in the Vision X-Ray. Only images that stay unsure after that pass go to the vision model. For comparison, the Bedrock setup costs about $0.002 per autopsy with
`gpt-oss-120b` and about $0.03 when the Claude Sonnet 5.5 fallback answers.

## Large files

The 5 MB limit allows about 300,000 rows. Past 20,000 rows in total, the stages whose memory grows with the row count
work on a sample: the embeddings, PCA and chart points, and the search index (`app/services/sampling.py`). Every row
is still scored by the Isolation Forest and the deterministic checks, and flagged rows are always kept in the sample.
When the index is sampled, `resurrection.indexing.reason` is `sampled`. Measured on a 300,000-row CSV with a 2 GiB
container limit: before, the ML worker was killed for running out of memory; now the peak is about 900 MiB.

Bump `PIPELINE_VERSION` in `app/services/cache.py` whenever a change alters what the pipeline returns for the same
bytes. `deploy-api` then runs the three presets after each deploy (a non-blocking step), so the cache holds results
from the current version before anyone visits.

## Switching LLM provider

The router talks to one OpenAI-compatible endpoint with one key, so a provider needs a text model and a vision model
on the same base URL. The same switch also takes `LLM_PROVIDER=bedrock` (see below), which is a variable like the rest. Switching takes no code change and no CI run:

```sh
# 1. New key as a new version of the same secret (never echoed or written to history).
read -rs "LLM_KEY?API key: " && echo
printf '%s' "$LLM_KEY" | gcloud secrets versions add necro-llm-key --data-file=- --project necrolegacy-api
unset LLM_KEY
# 2. Point the deploy at the provider, for example back to Groq:
gh variable set LLM_BASE_URL --body "https://api.groq.com/openai/v1"
gh variable set LLM_PRIMARY_MODEL --body "openai/gpt-oss-120b"
gh variable set LLM_PRIMARY_VISION --body "false"
gh variable set LLM_FALLBACK_MODEL --body "qwen/qwen3.8-27b"
gh variable set LLM_FALLBACK_REASONING_EFFORT --body "none"
# 3. Redeploy with the current image settings.
gh workflow run deploy-api --ref main
```

`gh variable delete <NAME>` returns a setting to the AxForge default in `deploy-api.yml`. Check the provider's model
list first, and whether it accepts `reasoning_effort` (AxForge rejects unknown fields with a 400).

## Using Amazon Bedrock

Bedrock replaces the free LLM with metered AWS models. The app already speaks it (`LLM_PROVIDER=bedrock`, the Converse
API, SigV4 signing), so this is configuration only. Text goes to `openai.gpt-oss-120b-1:0`; images go to Claude Sonnet
5.5 (`global.anthropic.claude-sonnet-5-5`), because gpt-oss cannot read them and the router skips a text-only model for
image requests. Claude is also the fallback if gpt-oss fails.

There is no free tier, so set the budget alert and the automatic cut-off (step 7) before the first call.

### Choosing the models

Cost per 1,000 autopsies, assuming about 2,500 input and 2,000 output tokens each (the real figure varies with the
file; reasoning tokens count as output). Prices are per million tokens, from AWS's pricing page where it lists them and
from price trackers otherwise; check the pricing page before relying on them.

| Model | Input / output | About per 1,000 autopsies | Notes |
|---|---|---|---|
| `openai.gpt-oss-120b-1:0` (default primary) | $0.15 / $0.60 | $1.60 | Text only. Plenty for short root-cause blurbs |
| `global.anthropic.claude-sonnet-5-5` (default fallback) | $2 / $10 (geo `us.` profile: $2.20 / $11) | $25 | Reads images |
| `global.anthropic.claude-sonnet-4-5-20250929-v1:0` (previous default) | $3 / $15 | $37.50 | A third dearer than 5.5 |
| `global.xai.grok-4.7` | $2 / $6 | $17 to $53 | Always reasons, so the output count is unpredictable; see below |

Text goes to the primary, so the fallback only costs money when the primary fails or an image needs reading, and the
dot-matrix preset is read locally now.

**Back to Sonnet 4.5.** Set `LLM_FALLBACK_MODEL` to its id and swap `claude-sonnet-5-5` for
`claude-sonnet-4-5-20250929-v1:0` in the three Claude statements of `docs/aws/bedrock-invoke-policy.json`.

**Grok 4.7 is not a good fit here.** Its reasoning is always on (default effort `high`), and those tokens are billed as
output and count against the app's 4,096-token reply cap, so a short answer can be cut off. The app does not send
`reasoning_effort` to Bedrock yet (only to OpenAI-compatible endpoints), and a different IAM resource pattern applies
(`inference-profile/global.xai.grok-4.7` and `foundation-model/xai.grok-4.7` in every region). Nothing in this
pipeline needs a long-horizon reasoning model.

### 1. Pick one region that serves both models

gpt-oss-120b runs in the region you call (no cross-region profile), and the Claude profile `global.anthropic...` routes
anywhere worldwide from a source region. `us-east-1` works for both; so do `us-east-2` and `us-west-2`. Use the same
region in every step below.

### 2. Switch the models on (once, by you, as an admin)

The old "Model access" page is gone; serverless models switch on at first use.

- **gpt-oss-120b**: nothing to do. It needs no AWS Marketplace subscription.
- **Claude Sonnet 5.5**: it is sold through AWS Marketplace and billed by Anthropic. In the Bedrock console (right
  region), open **Model catalog**, choose **Claude Sonnet 5.5**, open it in the **Playground**, and send one test
  message. That first call starts the Marketplace subscription, which needs `aws-marketplace:Subscribe` and
  `ViewSubscriptions` on the identity making it (an admin user has them) and a valid payment method on the account.
  Anthropic asks for a first-time use-case form for its older models (a description of the use and a website; your
  GitHub URL is fine). The console shows the form if this model needs it. Allow up to 15 minutes; until then calls may
  return `AccessDeniedException`.

The IAM user in step 3 does not need Marketplace permissions: they are only required for the first use in an account.

### 3. Create an IAM user that can only invoke those models

The policy is `docs/aws/bedrock-invoke-policy.json`. Replace `<ACCOUNT_ID>` (12 digits) and, if you chose another
region, `us-east-1`. Every inference call is authorized against the model *and* the project, so the first statement is
the account's `default` project; without it every call fails with `AccessDenied`.

| Statement | What it allows |
|---|---|
| `InvokeInTheDefaultProject` | Inference at all, in the account's default project |
| `InvokeGptOss` | The gpt-oss-120b model in the region |
| `ClaudeGlobalProfile`, `ClaudeRegionalModel`, `ClaudeGlobalModel` | The three resources a *global* inference profile needs: the profile in your region, the model in your region, and the region-less global model, each tied to that profile |

`bedrock:InvokeModel` also covers the Converse API the app uses. If your organization has a Service Control Policy that
denies regions, it must allow `aws:RequestedRegion` = `unspecified`, which global profiles use.

In the console: **IAM, Policies, Create policy, JSON**, paste the file (this copies it with your account id filled in on
macOS: `sed "s/<ACCOUNT_ID>/123456789012/g" docs/aws/bedrock-invoke-policy.json | pbcopy`), name it
`necro-bedrock-invoke`; then **Users, Create user** `necro-bedrock` (no console access) and attach that policy. Or:

```sh
aws iam create-user --user-name necro-bedrock
aws iam put-user-policy --user-name necro-bedrock --policy-name invoke-two-models --policy-document file://policy.json
```

### 4. Create the access key and store it in Secret Manager

The key goes straight into Secret Manager and is never printed. `printf '%s'` keeps a trailing newline out of the secret,
which would break request signing.

```sh
keys=$(aws iam create-access-key --user-name necro-bedrock --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text)
printf '%s' "$(echo "$keys" | awk '{print $1}')" | gcloud secrets create necro-aws-key-id --data-file=- --project "$PROJECT_ID"
printf '%s' "$(echo "$keys" | awk '{print $2}')" | gcloud secrets create necro-aws-secret --data-file=- --project "$PROJECT_ID"
unset keys
for s in necro-aws-key-id necro-aws-secret; do
  gcloud secrets add-iam-policy-binding "$s" --project "$PROJECT_ID" \
    --member="serviceAccount:$RUNTIME_SA" --role=roles/secretmanager.secretAccessor
done
```

The runtime service account (`$RUNTIME_SA`) reads the secrets when the instance starts. The deploy account does not need
to read them. To rotate later, `gcloud secrets versions add` new values and redeploy; delete the old key with
`aws iam delete-access-key`.

### 5. Check the user works before deploying

Run each in a subshell so the keys never reach your shell history (paste them when prompted):

```sh
( read -rs "AWS_ACCESS_KEY_ID?Key id: "; read -rs "AWS_SECRET_ACCESS_KEY?Secret: "; export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_REGION=us-east-1
  for m in openai.gpt-oss-120b-1:0 global.anthropic.claude-sonnet-5-5; do
    aws bedrock-runtime converse --model-id "$m" --messages '[{"role":"user","content":[{"text":"Reply with ok."}]}]' \
      --query 'output.message.content[-1].text' --output text
  done )
```

### 6. Switch the deployment

```sh
gh variable set LLM_PROVIDER --body bedrock
gh variable set AWS_REGION --body us-east-1        # optional: us-east-1 is the default
gh workflow run deploy-api --ref main
```

`deploy-api` then sets `LLM_PROVIDER=bedrock`, `AWS_REGION`, the two model ids and the two AWS secrets, and drops
`LLM_BASE_URL` and `LLM_API_KEY`. Override the models with `LLM_PRIMARY_MODEL`, `LLM_FALLBACK_MODEL` and
`LLM_PRIMARY_VISION` if you want different ones (a vision-capable primary needs `LLM_PRIMARY_VISION=true`). The last
workflow step runs the three presets and warns if one completes without being cached, which means a model call failed.

To go back to the free tier: `gh variable set LLM_PROVIDER --body openai_compatible` and redeploy. Nothing of Bedrock is
left on the service.

### 7. Watch the spend and cap it

Claude is billed through AWS Marketplace, so its charges do **not** appear under the Amazon Bedrock line. They show as a
product such as "Claude Sonnet 5.5 (Amazon Bedrock Edition)", sold by Anthropic. gpt-oss charges do appear under Amazon
Bedrock.

**See it.** Billing and Cost Management, Cost Explorer: set the range to the last 7 days, group by **Service**, and leave
the filters empty. To isolate Claude, filter **Billing entity = AWS Marketplace**. Data lags by up to a day.

**Alert on all of it.** The $5 budget from the start must have no Service filter. A budget filtered to Amazon Bedrock
would not count the Claude charges.

**Cut it off automatically.** A budget action can attach a deny policy to `necro-bedrock` when spend crosses a threshold,
so a runaway loop or an abused public demo stops at a known amount. With no model access the app still works: the
deterministic findings and the local OCR do not need a model, and explanations are marked skipped.

1. **IAM, Policies, Create policy, JSON**: paste `docs/aws/budget-deny-bedrock.json`, name it `necro-bedrock-deny`. This
   is the policy the action will attach; it is not attached to anything yet.
2. **IAM, Roles, Create role, Custom trust policy**: paste `docs/aws/budget-action-role-trust.json` (fill in your account
   id). On the permissions step choose **Create policy**, paste `docs/aws/budget-action-role-permissions.json` (it can only
   attach and detach policies on the one user `necro-bedrock`), then name the role `necro-budget-action`.
3. **Billing and Cost Management, Budgets**: open the $5 budget, **Edit**, then in the alerts step add a threshold at
   **80%** of the budgeted amount, based on **Actual**. Under **Attach actions** choose **Add action**, then **IAM
   policy**: pick the role `necro-budget-action`, the policy `necro-bedrock-deny` and the user `necro-bedrock`, and set
   **Automatically run the action** to Yes. Save.

The person setting this up needs the managed policy `AWSBudgetsActionsWithAWSResourceControlAccess` (an admin user already
has what it grants). Budgets refresh up to three times a day, so spend can pass the threshold before the action runs;
at about $0.03 per Claude-answered autopsy the overshoot is small. To turn the model back on after a cut-off, detach
`necro-bedrock-deny` from the user (IAM, Users, `necro-bedrock`, Permissions) or wait for the next month's budget.

**Optional: report by app.** Tag the user and activate the tag so Cost Explorer can group by it:
`aws iam tag-user --user-name necro-bedrock --tags Key=app,Value=necrolegacy`, then in Billing, **Cost allocation tags**,
filter by type **IAM principal** and activate `app`. A tag only appears after the user has made a call, may take a day to
become selectable and another day to fill in, and does not apply backwards. I could not confirm that it also covers the
Marketplace-billed Claude charges, so rely on the Billing entity filter for those.

### If it fails

| Log line or error | Cause | Fix |
|---|---|---|
| `AccessDeniedException ... on resource ...:project/default` | The project statement is missing from the policy | Use the current `docs/aws/bedrock-invoke-policy.json` |
| `AccessDeniedException` on Claude, right after setup | Subscription still finishing, or a use-case form is pending | Wait 15 minutes; check the email AWS sends; call `GetFoundationModelAvailability` |
| `AccessDeniedException ... is not authorized to perform bedrock:InvokeModel on ... inference-profile/global...` | One of the three Claude statements is missing or the account id or region is wrong | Compare the ARN in the error with the policy |
| `ValidationException: The provided model identifier is invalid` | The model is not served in that region | Pick a region from step 1 |
| `ThrottlingException` | Default quota for a new account is low | Request an increase in Service Quotas (Bedrock) |
| `LLM disabled: AWS credentials` in the Cloud Run log | The secrets are missing or unreadable by the runtime account | Re-check step 4 and the `secretAccessor` bindings |
| `llm primary attempt failed ... http_403` right after the budget alert fired | The budget action attached `necro-bedrock-deny` | Detach it, as described in step 7 |

## Before a live demo

- Open the site and run one preset a few minutes ahead. Cloud Run scales to zero, so the first request after a quiet
  spell waits for a cold start, and Neon's compute wakes on the first query.
- Run the three presets once: their results are cached in Redis for 24 hours, so during the demo each one replays
  in under a second, even if the LLM provider is having a bad day.
- Do not leave an uptime monitor pointed at the API; it keeps the instance awake and billed.


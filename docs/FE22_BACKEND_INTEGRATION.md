# FE-22: AI Draft Editor backend integration

## Frontend behavior

- The editor loads an existing draft with `GET /api/v1/drafts/{draft_id}`.
- The editor saves human edits with `PATCH /api/v1/drafts/{draft_id}`.
- A new draft is created with `POST /api/v1/campaigns/{campaign_id}/drafts`.
- `VITE_USE_MOCKS=false` is the default in `.env.example`; mock fixtures are used only when the flag is explicitly set to `true`.
- Draft data is no longer read from or written to browser `localStorage`. The API client's existing `localStorage` use is only for the authentication token/user session.

## Campaign workflow hand-off

Open the editor with an existing draft:

`/campaigns?draftId=<draft-uuid>`

Or create a draft from campaign context:

`/campaigns?campaignId=<campaign-uuid>&opportunityId=<opportunity-uuid>&recipientContactMethodId=<contact-method-uuid>&tone=hr`

The campaign workflow should navigate using real UUIDs returned by the backend. Supported tones are `hr`, `tpo`, and `startup_founder`.

## Persistence

The API repository uses the existing `campaign_drafts` table from migration `005_campaigns_drafts_approvals.sql`. It stores the original AI output separately from `edited_subject` and `edited_body`. Saving moves a generated draft to `needs_review`; approved/sent/rejected drafts are not editable through this endpoint.

## Important backend limitation in the supplied project snapshot

The supplied `POST /campaigns/{id}/drafts` implementation did not contain an AI generation service; it returned a hardcoded sample. This integration makes the endpoint create a persisted server-side draft record and labels the model as `server-template`. Connecting the Gemini generation pipeline and verified opportunity facts remains a separate backend enhancement; this FE-22 change does not claim that the template is an actual AI-generated result.

## Verification

Python and JavaScript/JSX syntax checks and OpenAPI YAML parsing passed in the build workspace. Full `pytest`, Vitest, and Vite build execution could not be completed in this workspace because required Python/Node dependencies were not installed and package registries were unreachable. Run the project commands in an environment with dependencies installed:

- `python -m pytest`
- `cd frontend && npm ci && npm test && npm run build`

# AI Engine Package (`ai`)

This package powers prompt generation, structured email drafting, safety checks, and error diagnostics for the outreach platform using Google Gemini Flash.

---

## The Three Cardinal Rules

1. **NO BACKEND IMPORTS**: Never import from `backend/`. This package must remain decoupled and testable in total isolation.
2. **NO DATABASE ACCESS**: Never connect to PostgreSQL or execute SQL queries. The caller passes dictionaries/Pydantic models, and the caller persists results.
3. **NO MESSAGE SENDING**: Never interact with email or messaging APIs. The AI only creates draft proposals. Human beings approve and send.

---

## Directory Overview

- `config.py`: Reads the Gemini settings from environment variables (see Configuration below).
- `gemini_client.py`: Wrapper for Gemini API with retry, backoff, and offline mock mode.
- `usage.py`: Token and cost tracking plus a response cache.
- `prompts/`: Versioned prompt templates and tone guides.
- `schemas/`: Pydantic models for structured outputs (`draft_output.py`).
- `validators/`: Strict fact-checker (`fact_check.py`), safety filters, and prompt-injection guard.
- `extraction/`: Experience parser, category classifier and company-name matcher.
- `explain/`: Explainer turning score reason codes into user-friendly text.
- `diagnosis/`: AI-assisted error root cause diagnosis.
- `fixtures/`: Offline test datasets and mock HTML snapshots.
- `evals/`: Automated evaluation benchmarks for CI.

---

## Configuration

Settings come from environment variables (copy them from `.env.example`; never commit real keys). All are optional:

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | none | API key. Blank counts as not set, and the client then stays in mock mode. |
| `GEMINI_MODEL` | `gemini-1.5-flash` | Model name. |
| `GEMINI_TIMEOUT_SECONDS` | `30` | Request timeout, a whole number above 0. |
| `GEMINI_MOCK_MODE` | `true` | `true`/`false` (also `1`/`0`, `yes`/`no`, `on`/`off`). |

A bad value does not crash the app. The default is used and a warning is logged. An unrecognised `GEMINI_MOCK_MODE` keeps mock mode on, so a typo can never switch on paid live calls. The API key is hidden from `repr()` and logs.

```python
from ai.config import get_ai_config

cfg = get_ai_config()
cfg.mock_mode, cfg.timeout_seconds
```

## Running the tests

```bash
GEMINI_MOCK_MODE=true pytest ai/evals
```

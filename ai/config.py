"""
AI Configuration Module.
Reads Gemini API configuration from environment variables.

Settings (all optional):
    GEMINI_API_KEY           API key. Blank counts as "not set".
    GEMINI_MODEL             Model name. Default: gemini-1.5-flash.
    GEMINI_TIMEOUT_SECONDS   Request timeout, a whole number > 0. Default: 30.
    GEMINI_MOCK_MODE         true/false (also 1/0, yes/no, on/off). Default: true.

A missing, blank or unrecognised value never crashes the app. The default is
used and a warning is logged. An unrecognised GEMINI_MOCK_MODE falls back to
mock mode, so a typo can never switch on paid live API calls by accident.
"""

import logging
import os
from dataclasses import dataclass, field
from typing import Optional

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "gemini-1.5-flash"
DEFAULT_TIMEOUT_SECONDS = 30
DEFAULT_MOCK_MODE = True

_TRUE_VALUES = frozenset({"true", "1", "yes", "y", "on"})
_FALSE_VALUES = frozenset({"false", "0", "no", "n", "off"})


@dataclass(frozen=True)
class AIConfig:
    # repr=False keeps the key out of logs, tracebacks and print(config).
    gemini_api_key: Optional[str] = field(repr=False)
    gemini_model: str
    timeout_seconds: int
    mock_mode: bool


def _read(name: str) -> Optional[str]:
    """The variable's value without surrounding spaces, or None if unset or blank."""
    value = os.getenv(name)
    if value is None:
        return None
    value = value.strip()
    return value or None


def _parse_timeout(raw: Optional[str]) -> int:
    if raw is None:
        return DEFAULT_TIMEOUT_SECONDS
    try:
        seconds = int(raw)
    except ValueError:
        seconds = 0
    if seconds <= 0:
        logger.warning(
            "Ignoring invalid GEMINI_TIMEOUT_SECONDS=%r (need a whole number > 0); "
            "using %d.", raw, DEFAULT_TIMEOUT_SECONDS,
        )
        return DEFAULT_TIMEOUT_SECONDS
    return seconds


def _parse_mock_mode(raw: Optional[str]) -> bool:
    if raw is None:
        return DEFAULT_MOCK_MODE
    value = raw.lower()
    if value in _TRUE_VALUES:
        return True
    if value in _FALSE_VALUES:
        return False
    logger.warning(
        "Ignoring unrecognised GEMINI_MOCK_MODE=%r (use true or false); "
        "staying in mock mode.", raw,
    )
    return DEFAULT_MOCK_MODE


def get_ai_config() -> AIConfig:
    """Loads AI configuration from environment variables."""
    return AIConfig(
        gemini_api_key=_read("GEMINI_API_KEY"),
        gemini_model=_read("GEMINI_MODEL") or DEFAULT_MODEL,
        timeout_seconds=_parse_timeout(_read("GEMINI_TIMEOUT_SECONDS")),
        mock_mode=_parse_mock_mode(_read("GEMINI_MOCK_MODE")),
    )

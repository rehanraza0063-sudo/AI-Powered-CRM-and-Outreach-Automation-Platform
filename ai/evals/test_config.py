"""Tests for ai/config.py (AI-01). Offline; they only set environment variables."""
import logging

import pytest

from ai.config import (
    DEFAULT_MODEL,
    DEFAULT_TIMEOUT_SECONDS,
    AIConfig,
    get_ai_config,
)

ENV_VARS = ("GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_TIMEOUT_SECONDS", "GEMINI_MOCK_MODE")


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ENV_VARS:
        monkeypatch.delenv(name, raising=False)


def test_defaults_when_nothing_is_set():
    cfg = get_ai_config()
    assert cfg == AIConfig(None, DEFAULT_MODEL, DEFAULT_TIMEOUT_SECONDS, True)


def test_valid_values_are_read(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "abc")
    monkeypatch.setenv("GEMINI_MODEL", "my-model")
    monkeypatch.setenv("GEMINI_TIMEOUT_SECONDS", "12")
    monkeypatch.setenv("GEMINI_MOCK_MODE", "false")
    cfg = get_ai_config()
    assert (cfg.gemini_api_key, cfg.gemini_model, cfg.timeout_seconds, cfg.mock_mode) == (
        "abc", "my-model", 12, False)


@pytest.mark.parametrize("raw", ["true", "TRUE", "True", "1", "yes", "on", " true ", "y"])
def test_mock_mode_true_values(monkeypatch, raw):
    monkeypatch.setenv("GEMINI_MOCK_MODE", raw)
    assert get_ai_config().mock_mode is True


@pytest.mark.parametrize("raw", ["false", "FALSE", "0", "no", "off", " false ", "n"])
def test_mock_mode_false_values(monkeypatch, raw):
    monkeypatch.setenv("GEMINI_MOCK_MODE", raw)
    assert get_ai_config().mock_mode is False


@pytest.mark.parametrize("raw", ["flase", "maybe", "enabled", "2", "", "   "])
def test_unrecognised_or_blank_mock_mode_stays_in_mock_mode(monkeypatch, raw):
    """A typo must never switch on paid live API calls."""
    monkeypatch.setenv("GEMINI_MOCK_MODE", raw)
    assert get_ai_config().mock_mode is True


def test_unrecognised_mock_mode_logs_a_warning(monkeypatch, caplog):
    monkeypatch.setenv("GEMINI_MOCK_MODE", "flase")
    with caplog.at_level(logging.WARNING, logger="ai.config"):
        get_ai_config()
    assert "GEMINI_MOCK_MODE" in caplog.text


@pytest.mark.parametrize("raw", ["", "abc", "30s", "3.5", "-5", "0", "   "])
def test_bad_timeout_falls_back_to_default_instead_of_crashing(monkeypatch, raw):
    monkeypatch.setenv("GEMINI_TIMEOUT_SECONDS", raw)
    assert get_ai_config().timeout_seconds == DEFAULT_TIMEOUT_SECONDS


def test_bad_timeout_logs_a_warning(monkeypatch, caplog):
    monkeypatch.setenv("GEMINI_TIMEOUT_SECONDS", "30s")
    with caplog.at_level(logging.WARNING, logger="ai.config"):
        get_ai_config()
    assert "GEMINI_TIMEOUT_SECONDS" in caplog.text


def test_timeout_with_spaces_is_accepted(monkeypatch):
    monkeypatch.setenv("GEMINI_TIMEOUT_SECONDS", " 45 ")
    assert get_ai_config().timeout_seconds == 45


@pytest.mark.parametrize("raw", ["", "   "])
def test_blank_model_uses_default(monkeypatch, raw):
    monkeypatch.setenv("GEMINI_MODEL", raw)
    assert get_ai_config().gemini_model == DEFAULT_MODEL


@pytest.mark.parametrize("raw", ["", "   "])
def test_blank_api_key_counts_as_not_set(monkeypatch, raw):
    monkeypatch.setenv("GEMINI_API_KEY", raw)
    assert get_ai_config().gemini_api_key is None


def test_api_key_is_never_shown_in_repr_or_str(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "sk-SECRET-123")
    cfg = get_ai_config()
    assert "sk-SECRET-123" not in repr(cfg)
    assert "sk-SECRET-123" not in str(cfg)
    assert cfg.gemini_api_key == "sk-SECRET-123"   # still usable by the client


def test_warnings_never_contain_the_api_key(monkeypatch, caplog):
    monkeypatch.setenv("GEMINI_API_KEY", "sk-SECRET-123")
    monkeypatch.setenv("GEMINI_TIMEOUT_SECONDS", "bad")
    monkeypatch.setenv("GEMINI_MOCK_MODE", "bad")
    with caplog.at_level(logging.WARNING, logger="ai.config"):
        get_ai_config()
    assert "sk-SECRET-123" not in caplog.text


def test_config_is_frozen():
    cfg = get_ai_config()
    with pytest.raises(Exception):
        cfg.mock_mode = False

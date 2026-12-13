#!/usr/bin/env python3
"""Shared, literal HF credential lookup for the two model downloaders.

Default stdout is captured internally by the shell callers. --check never
prints the credential. Nothing sources/evaluates shell configuration.
"""
import argparse
import json
import os
from pathlib import Path
import re
import sys


class CredentialError(ValueError):
    pass


def clean(value):
    value = value.strip()
    if not value or value.startswith(("hf_xxx", "hf_yourtoken")):
        return ""
    if any(ord(char) < 32 or ord(char) == 127 for char in value):
        raise CredentialError("HF credential must be a single line without control characters")
    return value


def read_file(file):
    try:
        return file.read_text(encoding="utf-8")
    except FileNotFoundError:
        return ""
    except (OSError, UnicodeError) as error:
        raise CredentialError("Cannot read the configured HF credential file") from error


def resolve(repo, environment):
    token = clean(environment.get("HF_TOKEN", ""))
    if token:
        return token, "HF_TOKEN"
    for line in read_file(repo / ".env.local").splitlines():
        match = re.match(r"^\s*(?:export\s+)?HF_TOKEN\s*=\s*(.*?)\s*$", line)
        if match:
            value = match.group(1)
            if len(value) >= 2 and value[0] in "\"'" and value[-1] == value[0]:
                value = value[1:-1]
            token = clean(value)
            if token:
                return token, "repository .env.local"
            break
    if environment.get("HF_TOKEN_PATH"):
        file, source = Path(environment["HF_TOKEN_PATH"]).expanduser(), "HF_TOKEN_PATH"
    elif environment.get("HF_HOME"):
        file, source = Path(environment["HF_HOME"]).expanduser() / "token", "HF_HOME/token"
    else:
        cache = environment.get("XDG_CACHE_HOME")
        base = Path(cache).expanduser() if cache else Path.home() / ".cache"
        file, source = base / "huggingface/token", "HF token cache"
    token = clean(read_file(file))
    return token, source if token else "none"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-dir", type=Path, default=Path(__file__).resolve().parents[1])
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--check", action="store_true")
    actions.add_argument("--redact", action="store_true")
    actions.add_argument("--curl-config", action="store_true")
    arguments = parser.parse_args()
    if arguments.redact:
        text = sys.stdin.read()
        selected = os.environ.get("HF_TOKEN", "")
        if selected:
            text = text.replace(selected, "<REDACTED>")
        sys.stdout.write(re.sub(r"hf_[A-Za-z0-9_-]+", "<REDACTED>", text))
        return
    if arguments.curl_config:
        token = clean(os.environ.get("HF_TOKEN", ""))
        if token:
            print("header = " + json.dumps("Authorization: Bearer " + token))
        return
    token, source = resolve(arguments.repo_dir, os.environ)
    if arguments.check:
        print(json.dumps({"configured": bool(token), "source": source}))
    else:
        print(token)


if __name__ == "__main__":
    try:
        main()
    except CredentialError as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)

"""Finish onboarding of the local development Home Assistant without clicking through the UI.

Creates the user ``dev`` (password ``dev``), completes the remaining onboarding steps and stores a
refresh token in ``dev/.auth.json`` for scripts and end-to-end tests. Safe to re-run: when
onboarding is already done it only reports that.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

AUTH_FILE = Path(__file__).resolve().parent.parent / "dev" / ".auth.json"


def _request(
    url: str, data: dict[str, object] | None = None, *, form: bool = False, token: str | None = None
) -> object:
    headers = {"Content-Type": "application/x-www-form-urlencoded" if form else "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    body = None
    if data is not None:
        body = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
    req = urllib.request.Request(url, data=body, headers=headers, method="POST" if body else "GET")  # noqa: S310
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310
        payload = resp.read()
    return json.loads(payload) if payload else {}


def _as_dict(value: object) -> dict[str, object]:
    if not isinstance(value, dict):
        sys.exit(f"Unexpected response from Home Assistant: {value!r}")
    return {str(k): v for k, v in value.items()}


def _wait_until_up(base: str, timeout_s: int) -> None:
    deadline = time.monotonic() + timeout_s
    while True:
        try:
            _request(f"{base}/api/onboarding")
        except urllib.error.URLError, ConnectionError, TimeoutError:
            if time.monotonic() > deadline:
                sys.exit(f"Home Assistant at {base} did not start within {timeout_s} s")
            time.sleep(2)
        else:
            return


def main() -> None:
    """Run onboarding against the given base URL."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://localhost:18123")
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    base: str = args.url.rstrip("/")
    client_id = f"{base}/"

    _wait_until_up(base, args.timeout)
    steps = _request(f"{base}/api/onboarding")
    if not isinstance(steps, list):
        sys.exit(f"Unexpected onboarding status: {steps!r}")
    pending = {s.get("step") for s in steps if isinstance(s, dict) and not s.get("done")}
    if "user" not in pending:
        print("Onboarding already completed; nothing to do.")
        return

    user = _as_dict(
        _request(
            f"{base}/api/onboarding/users",
            {
                "client_id": client_id,
                "name": "Dev",
                "username": "dev",
                "password": "dev",
                "language": "pl",
            },
        )
    )
    tokens = _as_dict(
        _request(
            f"{base}/auth/token",
            {
                "grant_type": "authorization_code",
                "code": user["auth_code"],
                "client_id": client_id,
            },
            form=True,
        )
    )
    access = str(tokens["access_token"])
    _request(f"{base}/api/onboarding/core_config", {}, token=access)
    _request(f"{base}/api/onboarding/analytics", {}, token=access)
    _request(
        f"{base}/api/onboarding/integration",
        {"client_id": client_id, "redirect_uri": f"{base}/?auth_callback=1"},
        token=access,
    )

    AUTH_FILE.write_text(
        json.dumps(
            {
                "url": base,
                "client_id": client_id,
                "refresh_token": tokens["refresh_token"],
            },
            indent=2,
        )
    )
    print(f"Onboarding done. Log in at {base} as dev/dev. Token saved to {AUTH_FILE}.")


if __name__ == "__main__":
    main()

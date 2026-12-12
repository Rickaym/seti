from typing import Any

from seti_ea.reach_text import reach_text


def item(**fields: Any) -> dict[str, Any]:
    base = {
        "key": "x",
        "group": "network",
        "name": "x",
        "detail": None,
        "state": "on",
        "source": "fixed",
        "why": None,
        "lever": {"kind": "none"},
        "agent_ask": None,
        "ea_may": False,
        "used": None,
    }
    return {**base, **fields}


def test_off_items_carry_their_reason_and_the_users_lever() -> None:
    reach = {
        "isolation": "closed",
        "items": [
            item(
                key="host:api.vendor.test:443",
                name="api.vendor.test",
                state="off",
                why={"code": "not_allowed", "text": "Refused 3 times: not on its allowlist"},
                lever={"kind": "allow_host", "host": "api.vendor.test", "port": 443},
            ),
            item(
                key="github",
                group="keys",
                name="GitHub",
                state="off",
                why={"code": "no_token", "text": "Its credential has no GitHub token"},
                lever={"kind": "page", "page": "credentials"},
            ),
            item(
                key="mcp:linear",
                group="tools",
                name="linear",
                state="limited",
                why={"code": "sign_in_expired", "text": "Sign-in expired"},
                lever={"kind": "sign_in", "server": "linear"},
            ),
        ],
    }
    text = reach_text("Billing", reach)
    assert text.startswith(
        "Billing. Network: off: api.vendor.test (Refused 3 times: not on its allowlist; the user can allow "
        "the host). Keys: off: GitHub (Its credential has no GitHub token; the user changes it in Settings, "
        "Credentials). Tools: not working: linear (Sign-in expired; the user signs in to linear). "
    )


def test_a_sandboxed_agent_is_never_told_to_leave_the_sandbox() -> None:
    reach = {
        "isolation": "closed",
        "items": [
            item(
                key="net:other",
                name="Other protocols",
                state="off",
                why={"code": "not_http", "text": "Only HTTP and HTTPS leave the sandbox"},
                lever={"kind": "switch", "key": "sandbox"},
            )
        ],
    }
    text = reach_text("Billing", reach)
    assert "Other protocols (Only HTTP and HTTPS leave the sandbox)" in text
    assert "changes it" not in text


def test_an_agent_outside_the_sandbox_hears_how_to_turn_it_on() -> None:
    reach = {
        "isolation": "none",
        "items": [
            item(
                key="network",
                name="Network",
                detail="No sandbox",
                state="host",
                why={
                    "code": "sandbox_off",
                    "text": "Its sandbox is off, so it has this machine's own access",
                },
                lever={"kind": "switch", "key": "sandbox"},
            )
        ],
    }
    assert "this machine's own: Network (No sandbox; Its sandbox is off, so it has this machine's own " in (
        reach_text("Billing", reach)
    )


def test_nothing_but_names_and_seti_words_enter_the_text() -> None:
    reach = {
        "isolation": "closed",
        "items": [
            item(
                key="connection:1",
                group="keys",
                name="Stripe",
                detail="api.stripe.com",
                value="sk_live_secret",
                header="Bearer sk_live_secret",
            )
        ],
    }
    text = reach_text("Billing", reach)
    assert "Keys: on: Stripe (api.stripe.com)" in text
    assert "sk_live" not in text


def test_it_names_the_hosts_the_agent_reached_most() -> None:
    reach = {
        "isolation": "closed",
        "days": 7,
        "counting_since": "2026-12-12",
        "items": [item(name="Network")],
        "reached": [
            {"host": f"h{n}.test", "port": 443, "via": "allowlist", "requests": 10 - n, "writes": 0}
            for n in range(7)
        ],
    }
    assert (
        "Reached in its last 7 days, counted since 2026-12-12: h0.test (10 requests), h1.test "
        "(9 requests), h2.test (8 requests), h3.test (7 requests), h4.test (6 requests) and 2 more."
    ) in reach_text("Billing", reach)

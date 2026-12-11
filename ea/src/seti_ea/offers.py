"""What Seti offers a new install, in the EA's words: starter rules and example roles."""

from seti_ea.format import and_list
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import dicts


async def starter_rule_lines(seti: SetiClient) -> list[str]:
    """One line naming the servers Seti offers starter rules for, which only the user applies."""
    try:
        sets = dicts(await seti.get("/permissions/starter-rules"))
    except SetiError:
        return []
    if not sets:
        return []
    names = and_list([str(s.get("label")) for s in sets])
    return [
        f"Starter rules wait for {names} in Settings, Permissions: they allow its reads, hold its sends "
        "for review and ask before its deletes. Only the user applies or declines them; you cannot."
    ]


async def example_role_lines(seti: SetiClient) -> list[str]:
    """One line naming the example roles not added yet, which create_context_pack adds."""
    try:
        examples = [e for e in dicts(await seti.get("/context/examples")) if e.get("added") is not True]
    except SetiError:
        return []
    if not examples:
        return []
    names = and_list([f"{e.get('name')} (example {e.get('id')})" for e in examples])
    return [f"Example roles the user can add, with create_context_pack and example: {names}."]

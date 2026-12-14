#!/usr/bin/env python3
"""Launch an installed app ONCE. Never retries, never loops.

Why: every launch request that fails on the device (e.g. right after an install, while
launchservices has not refreshed) pops a verification prompt on the phone. Repeating the
request multiplies those prompts. So this script:
  * makes exactly one launch request per invocation
  * on failure, prints one clear message and exits non-zero (no retry, no sleep loop)
  * refuses to run again within a cooldown window after a failure (default 120 s), so even a
    caller that wraps it in `for`/`while` cannot spam the device. Override only on explicit
    request with --force.

Usage: python3 launch_once.py <bundle-id> [--force]
"""
import asyncio, os, sys, time, json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

COOLDOWN_S = 120
STATE_DIR = os.path.expanduser("~/.cache/ios-dev")
STATE_FILE = os.path.join(STATE_DIR, "launch_once.json")


def _load():
    try:
        return json.load(open(STATE_FILE))
    except Exception:
        return {}


def _save(d):
    os.makedirs(STATE_DIR, exist_ok=True)
    with open(STATE_FILE, "w") as f:
        json.dump(d, f)


async def _launch(bundle_id):
    from session import CoreDeviceSession
    from pymobiledevice3.services.dvt.instruments import DvtProvider
    from pymobiledevice3.services.dvt.instruments.process_control import ProcessControl
    async with CoreDeviceSession() as s:
        async with DvtProvider(s.rsd) as prov:
            async with ProcessControl(prov) as pc:
                return await pc.launch(bundle_id)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    force = "--force" in sys.argv[1:]
    if len(args) != 1 or args[0] in ("-h", "--help"):
        print(__doc__)
        return 0 if len(args) == 1 else 2
    bid = args[0]

    st = _load()
    last_fail = st.get(bid, {}).get("failed_at", 0)
    wait = COOLDOWN_S - (time.time() - last_fail)
    if not force and wait > 0:
        print(f"⏸  LAUNCH SKIPPED: the previous launch of {bid} failed {int(time.time()-last_fail)}s ago.\n"
              f"   Not retrying (each failed request pops a verification prompt on the phone).\n"
              f"   Ask the user to open the app manually, or wait {int(wait)}s. Use --force only if the user says so.")
        return 3

    try:
        pid = asyncio.run(_launch(bid))
    except Exception as e:
        st[bid] = {"failed_at": time.time(), "error": f"{type(e).__name__}: {str(e)[:160]}"}
        _save(st)
        print(f"❌ LAUNCH FAILED (single attempt, no retry): {type(e).__name__}\n"
              f"   Ask the user to tap the app icon on the phone, then verify with a read-only probe.")
        return 1

    st.pop(bid, None)
    _save(st)
    print(f"✅ LAUNCH OK pid={pid}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

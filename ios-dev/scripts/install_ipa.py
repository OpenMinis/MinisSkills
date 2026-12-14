#!/usr/bin/env python3
"""Install an already signed IPA using install_from_local from pymobiledevice3 11.x.

Speed note (measured on iOS 27.x, same 500 KB IPA):
  - app NOT running  ->  install takes ~5-15 s
  - app RUNNING      ->  install takes ~170-215 s (iOS waits for the running process; the
                         time is spent between "Install sent" and "GeneratingApplicationMap",
                         not in the upload, which is ~0.4 s)
So this script terminates the running instance of the app before installing.
Disable with --no-kill, or IOSDEV_NO_KILL=1.
"""
import asyncio, os, sys, time, plistlib, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from session import CoreDeviceSession
from pymobiledevice3.services.installation_proxy import InstallationProxyService


def bundle_id_of(ipa: str):
    try:
        with zipfile.ZipFile(ipa) as z:
            for n in z.namelist():
                parts = n.split("/")
                if len(parts) == 3 and parts[0] == "Payload" and parts[2] == "Info.plist":
                    return plistlib.loads(z.read(n)).get("CFBundleIdentifier")
    except Exception:
        pass
    return None


async def kill_running(sess, bundle_id: str):
    """Best effort: terminate a running instance so installd does not wait for it."""
    try:
        from pymobiledevice3.services.dvt.instruments import DvtProvider
        from pymobiledevice3.services.dvt.instruments.device_info import DeviceInfo
        from pymobiledevice3.services.dvt.instruments.process_control import ProcessControl
        exe = None
        # executable name == last path component of the .app, resolve via installed apps
        inst = InstallationProxyService(sess.rsd)
        apps = await inst.get_apps()
        info = apps.get(bundle_id)
        if info:
            exe = info.get("CFBundleExecutable")
        if not exe:
            return False
        async with DvtProvider(sess.rsd) as prov:
            async with DeviceInfo(prov) as di:
                procs = await di.proclist()
                pids = [p["pid"] for p in procs if p.get("name") == exe]
            if not pids:
                return False
            async with ProcessControl(prov) as pc:
                for pid in pids:
                    await pc.kill(pid)
            print(f"🛑 stopped running {exe} (pid {', '.join(map(str, pids))}) so the install does not wait for it", flush=True)
            return True
    except Exception as e:
        print(f"ℹ️  skip pre-kill ({type(e).__name__}: {str(e)[:80]})", flush=True)
        return False


async def main(ipa, do_kill=True):
    last = [-1]
    t0 = time.time()
    def on_progress(pct, *a):
        p = int(pct)
        if p // 10 != last[0] // 10 or p >= 100:
            print(f"  progress {p}%  (+{time.time()-t0:.0f}s)", flush=True); last[0] = p
    async with CoreDeviceSession() as sess:
        print("📱 Tunnel established, starting install", os.path.basename(ipa), flush=True)
        bid = bundle_id_of(ipa)
        if do_kill and bid and not os.environ.get("IOSDEV_NO_KILL"):
            await kill_running(sess, bid)
        inst = InstallationProxyService(sess.rsd)
        await inst.install_from_local(ipa, handler=on_progress)
        print(f"✅ install_from_local returned without exceptions ({time.time()-t0:.0f}s)", flush=True)

if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--no-kill")]
    do_kill = not any(a == "--no-kill" for a in sys.argv[1:])
    if len(args) != 1 or args[0] in ("-h", "--help"):
        print("Usage: python3 install_ipa.py [--no-kill] <signed .ipa>\n"
              "Installs the IPA onto this device over the local loopback (10.7.0.1); requires: pairing file, loopback VPN, phone connected to Wi-Fi.\n"
              "A running instance of the app is stopped first (installing over a running app takes ~3 min instead of ~6 s).\n"
              "Run python3 doctor.py --device first to check that the environment is ready.")
        sys.exit(0 if len(args) == 1 else 2)
    if not os.path.isfile(args[0]):
        sys.exit(f"❌ file not found: {args[0]}")
    asyncio.run(main(args[0], do_kill))

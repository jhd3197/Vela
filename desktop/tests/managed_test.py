"""Managed app snapshots and independent device logins in a real browser."""
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import urlsplit

from runtime_test import DeviceFixture, HUB

sys.path[:0] = [str(HUB), str(HUB / "tests/fixtures/managed-web")]
import fixture_build  # noqa: E402


def install_fixture(hub, package):
    hub("/api/settings", "PATCH", {"updates": {"check": False}})
    review = hub("/api/managed/review", "POST", {"folder": str(package)})
    hub(f"/api/managed/review/{review['review']}/install", "POST", {
        "artifactDigest": review["artifactDigest"],
        "packageDigest": review["packageDigest"],
        "trust": "trusted-native",
    })


class ManagedDevices(DeviceFixture):
    def test_restore_and_reopen_one_device_while_the_other_stays_signed_in(self):
        temp = tempfile.TemporaryDirectory(prefix="vela-managed-devices-")
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        package = fixture_build.build_package(root / "package")
        studio, first = self.launch(root / "Studio")
        _, second = self.launch(root / "Travel")
        start = f"/api/managed/{fixture_build.APP_ID}/start"
        for url in (first, second):
            hub = self.dashboard(url)
            install_fixture(hub, package)
            hub(start, "POST")

        # The browser holds Travel open during the restart. Only the new
        # loopback address passes over the pipe, never an app credential.
        script = Path(__file__).with_name("managed.cjs")
        with subprocess.Popen(
            ["node", str(script), first, second], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, text=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ) as browser:
            try:
                self.assertEqual(browser.stdout.readline().strip(), "restart")
                self.sleep(studio)
                with socket.socket() as occupied:
                    occupied.bind(("127.0.0.1", urlsplit(first).port))
                    occupied.listen()
                    _, reopened = self.launch(root / "Studio")
                    self.assertNotEqual(reopened, first)
                    self.dashboard(reopened)(start, "POST")
                    browser.stdin.write(reopened + "\n")
                    browser.stdin.flush()
                    self.assertEqual(browser.wait(timeout=60), 0)
            finally:
                browser.stdin.close()
                if browser.poll() is None:
                    browser.terminate()


if __name__ == "__main__":
    unittest.main()

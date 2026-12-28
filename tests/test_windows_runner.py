"""Background app controls should never bring up a Windows console."""

from contextlib import ExitStack
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from vela.runners.windows import WindowsRunner


class WindowsProcessApps(unittest.TestCase):
    def test_launch_and_stop_both_suppress_console_creation(self):
        runner = WindowsRunner()
        # Exercise Windows' flags on other CI hosts without spawning a shell.
        group = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)
        hidden = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(subprocess, "CREATE_NEW_PROCESS_GROUP", group, create=True),
            patch.object(subprocess, "Popen") as launch,
            patch("vela.runners.windows.pid_ctime", return_value=123),
        ):
            root = Path(directory)
            launch.return_value.pid = 42
            self.assertEqual(
                runner.launch("demo", "demo", root, root / "demo.log"), (42, 123)
            )
            self.assertEqual(launch.call_args.kwargs["creationflags"], group | hidden)
        with (
            patch("vela.runners.windows.pid_alive", side_effect=[True, False]),
            patch.object(subprocess, "run") as stop,
        ):
            runner.stop(42)
            self.assertEqual(
                stop.call_args.args[0], ["taskkill", "/PID", "42", "/T", "/F"]
            )
            self.assertEqual(stop.call_args.kwargs["creationflags"], hidden)

    @unittest.skipUnless(os.name == "nt", "Requires a Windows process tree")
    def test_console_free_child_still_logs_and_stops(self):
        runner = WindowsRunner()
        with tempfile.TemporaryDirectory() as directory, ExitStack() as processes:
            root = Path(directory)
            (root / "probe.py").write_text(
                "import ctypes, time\n"
                "print(bool(ctypes.windll.kernel32.GetConsoleWindow()), flush=True)\n"
                "time.sleep(15)\n",
                encoding="utf-8",
            )
            log = root / "probe.log"
            # The runner tracks PIDs. Keep the real process handle until the
            # test has checked shutdown, then reap it before removing the log.
            popen = subprocess.Popen

            def track_process(*args, **kwargs):
                return processes.enter_context(popen(*args, **kwargs))

            with patch.object(subprocess, "Popen", track_process):
                pid, created = runner.launch(
                    "demo", f'"{sys.executable}" probe.py', root, log
                )
            try:
                deadline = time.monotonic() + 5
                while not log.stat().st_size and time.monotonic() < deadline:
                    time.sleep(0.05)
                self.assertEqual(log.read_text().strip(), "False")
                self.assertTrue(runner.status(pid, created))
            finally:
                if runner.status(pid, created):
                    runner.stop(pid)
            self.assertFalse(runner.status(pid, created))

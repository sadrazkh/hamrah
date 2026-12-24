from pathlib import Path
import unittest

ROOT = Path(__file__).parents[2] / "android/app/src/main/kotlin/hamrah"
# These read only times that the same app wrote with Instant.toString, which always ends in Z.
LOCAL = {"backup/GuestBackup.kt", "storage/Writing.kt", "sync/DeferredEdits.kt"}


class AndroidTimeTests(unittest.TestCase):
    def test_server_times_use_the_reader_that_works_on_every_supported_phone(self):
        strict = {path.relative_to(ROOT).as_posix() for path in ROOT.rglob("*.kt")
                  if any(call in path.read_text(encoding="utf-8") for call in ("Instant.parse(", "Instant::parse"))}
        self.assertEqual(strict, LOCAL, "Instant.parse rejects +00:00 before Java 12. Use serverTime for server data.")


if __name__ == "__main__":
    unittest.main()

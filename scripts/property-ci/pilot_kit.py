"""Build the offline TTGO pilot from its tracked inputs, or check the shipped ZIP."""
import argparse
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

DOCS = Path(__file__).resolve().parents[2] / "docs" / "property-based-testing"
ARCHIVE = DOCS / "pilot-kit.zip"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify without writing")
    args = parser.parse_args()
    tracked = subprocess.check_output(["git", "ls-files", "-z", "pilot"], cwd=DOCS)
    # The launch/restart test imports code outside the portable kit. The standalone
    # QA exercise already embeds the blind report, so it works as a single file.
    exclude = {"pilot/evidence.test.mjs", "pilot/qa/report.html"}
    names = sorted(set(tracked.decode().split("\0")) - exclude - {""})
    if "pilot/WALKTHROUGH.html" not in names or "pilot/lab/package-lock.json" not in names:
        raise SystemExit("Stage the pilot sources before building the archive.")
    if not args.check:
        with ZipFile(ARCHIVE, "w") as archive:
            for name in names:
                entry = ZipInfo(name)
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, (DOCS / name).read_bytes(), compress_type=ZIP_DEFLATED)
    with ZipFile(ARCHIVE) as archive:
        if archive.namelist() != names:
            raise SystemExit("Archive file list differs from the tracked pilot.")
        for name in names:
            if archive.read(name) != (DOCS / name).read_bytes():
                raise SystemExit(f"Rebuild the archive after changing {name}.")
    print(f"Verified {len(names)} pilot files.")


if __name__ == "__main__":
    main()

import argparse
import json
import os
import sys

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

from guest_generator import AccountGenerator


def main() -> int:
    parser = argparse.ArgumentParser(description="Non-interactive Guest Account Generator")
    parser.add_argument("--count", type=int, default=4)
    parser.add_argument("--region", type=str, default="BD")
    parser.add_argument("--prefix", type=str, default="CDX")
    parser.add_argument("--active", type=str, default="true")
    args = parser.parse_args()

    count = max(1, min(20, int(args.count)))
    region = str(args.region or "BD").strip().upper()
    prefix = str(args.prefix or "CDX").strip().rstrip("_") or "CDX"
    active_mode = str(args.active).strip().lower() in ("1", "true", "yes", "on")

    def _cb(msg: str) -> None:
        print(f"[GEN] {msg}", flush=True)

    results = AccountGenerator.generate_batch(
        count=count,
        region=region,
        prefix=prefix,
        active_mode=active_mode,
        callback=_cb,
    )
    print("__GEN_DONE__" + json.dumps({"created": len(results), "accounts": [{"uid": r.get("uid"), "name": r.get("name"), "region": r.get("region"), "status": r.get("status")} for r in results]}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

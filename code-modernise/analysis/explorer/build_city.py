"""Build the layout of the GEN code city zone of the 3D System city (system-city.html). No network access.

Run from the workspace root (code-modernise):  python -I analysis/explorer/build_city.py [slice]
Reads analysis/explorer/data/<slice>/system.json. Writes analysis/explorer/data/<slice>/city.json.

Each domain is a district. Each node is a lot in the grid of its district. The page sets the height and the
colour of each building, so this file holds only the ground plan:
  districts  [{id, name, phase, x, z, w, d, count}]: the centre and the size of each district
  nodes      {id: [x, z]}: the centre of each lot
  lot        the size of one lot (the building is smaller, to leave a street)
In a district, the lots go in rows: the code blocks first, the largest (most lines) first, then the data stores.
The districts are packed in shelves, the largest first. The same system.json always gives the same city.
Research note: three-d-system-overview-research.md.
"""

import datetime
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from slices import pick  # noqa: E402  the slices (slices.py)
LOT = 1.6        # lot size; a building is 1.0 wide
PAD = 1.2        # space between the lots and the edge of the district
GAP = 2.5        # street between two districts


def lot_order(n):
    return (n["kind"] == "datastore", -(n.get("loc") or 0), n["id"])


def build(slice_id):
    with open(os.path.join(HERE, "data", slice_id, "system.json"), encoding="utf-8") as f:
        sys_ = json.load(f)
    members = {d["id"]: [] for d in sys_["domains"]}
    for n in sys_["nodes"]:
        members.setdefault(n["domain"], []).append(n)
    names = {d["id"]: d for d in sys_["domains"]}

    blocks = []
    for did, ns in members.items():
        if not ns:
            continue
        ns.sort(key=lot_order)
        cols = math.ceil(math.sqrt(len(ns)))
        rows = math.ceil(len(ns) / cols)
        blocks.append({"id": did, "nodes": ns, "cols": cols,
                       "w": cols * LOT + 2 * PAD, "d": rows * LOT + 2 * PAD})

    # Shelf packing: the largest district first; a new shelf when the row is wider than the target.
    blocks.sort(key=lambda b: (-b["w"] * b["d"], b["id"]))
    target = math.sqrt(sum((b["w"] + GAP) * (b["d"] + GAP) for b in blocks)) * 1.15
    x = z = shelf = 0.0
    for b in blocks:
        if x > 0 and x + b["w"] > target:
            x, z, shelf = 0.0, z + shelf + GAP, 0.0
        b["x0"], b["z0"] = x, z
        x += b["w"] + GAP
        shelf = max(shelf, b["d"])
    width = max(b["x0"] + b["w"] for b in blocks)
    depth = max(b["z0"] + b["d"] for b in blocks)
    ox, oz = width / 2, depth / 2

    r = lambda v: round(v, 2)
    districts, lots = [], {}
    for b in blocks:
        d = names.get(b["id"], {"name": b["id"], "phase": None})
        districts.append({"id": b["id"], "name": d["name"], "phase": d.get("phase"), "count": len(b["nodes"]),
                          "x": r(b["x0"] + b["w"] / 2 - ox), "z": r(b["z0"] + b["d"] / 2 - oz),
                          "w": r(b["w"]), "d": r(b["d"])})
        for i, n in enumerate(b["nodes"]):
            lots[n["id"]] = [r(b["x0"] + PAD + (i % b["cols"] + 0.5) * LOT - ox),
                             r(b["z0"] + PAD + (i // b["cols"] + 0.5) * LOT - oz)]
    out = {"slice": slice_id, "built": datetime.datetime.now().isoformat(timespec="seconds"),
           "source": f"analysis/explorer/data/{slice_id}/system.json", "lot": LOT,
           "size": [r(width), r(depth)], "districts": districts, "nodes": lots}
    path = os.path.join(HERE, "data", slice_id, "city.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    missing = len(sys_["nodes"]) - len(lots)
    print(f"{slice_id}: {len(districts)} districts, {len(lots)} lots, city {width:.0f} x {depth:.0f}, "
          f"nodes with no lot: {missing}")


def main():
    for s in pick(sys.argv[1:]):
        build(s)


if __name__ == "__main__":
    main()

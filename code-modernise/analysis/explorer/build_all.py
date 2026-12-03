"""Run every offline build of the explorer for every slice, in order, then write the "has" map. No AI, no network.

Run from the explorer folder, or from the workspace root (code-modernise):
  python -I build_all.py              # every slice in slices.py
  python -I build_all.py sample_orders   # one slice

The order: build_explorer_data.py, build_rules_index.py, build_tests.py, build_erd_data.py (it also runs
build_attribute_usage.py), build_city.py, build_decisions.py (the decision review deck of a slice with mined decisions),
build_gates.py (the records of people: decision tables, policy, business rules). A build with no input for a slice says
so and goes on.

At the end it prints, for each slice, the parts that it has no data for (slices.py, has()). It stops at the first
build that fails.
"""

import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from slices import linked_line, pick, write_has  # noqa: E402  the slices (slices.py)
from chain import write_chain  # noqa: E402  the layers of the traceability chain (chain.py)


def run(*cmd):
    shown = [os.path.basename(cmd[0]), *(os.path.basename(c) if c.startswith(HERE) else c for c in cmd[1:])]
    print(f"\n$ {' '.join(shown)}", flush=True)
    if subprocess.run(cmd).returncode:
        raise SystemExit(f"Failed: {' '.join(cmd)}")


def main():
    args = sys.argv[1:]
    names = pick([a for a in args if not a.startswith("--")])
    py = lambda script, *rest: run(sys.executable, "-I", os.path.join(HERE, script), *rest)
    py("build_explorer_data.py", *names)
    py("build_rules_index.py", *names)
    py("build_tests.py", *names)   # the prototype tests that name a rule; a clone has no prototype and keeps tests.json
    py("build_erd_data.py", *names)
    py("build_city.py", *names)
    py("build_decisions.py", *names)
    py("build_gates.py", *names)       # after build_decisions.py: the records of people, checked (the gated layers)
    print()
    rows = write_has(names)["slices"]
    write_chain(names)    # data/chain.json: the state of every slice on every layer of the chain (chain.py)
    for row in rows:
        if row["id"] in names:
            missing = [k for k, v in row["has"].items() if not v]
            print(f"{row['id']}: no data for {', '.join(missing)}" if missing else f"{row['id']}: data for every part")
            print(f"  {linked_line(row['has'])}")


if __name__ == "__main__":
    main()

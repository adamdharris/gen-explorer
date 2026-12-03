"""Where the build scripts find their inputs. No AI.

In the code-modernise workspace the explorer is analysis/explorer, and the inputs are the live analysis/<slice>/ and
legacy/<slice>/ folders beside it. In a clone of the explorer repo the inputs are
the copies in inputs/analysis/ and inputs/legacy/. GEN_EXPLORER_INPUTS names another folder
that holds analysis/ and legacy/.
"""

import os

HERE = os.path.dirname(os.path.abspath(__file__))
_PARENT = os.path.dirname(HERE)

if os.environ.get("GEN_EXPLORER_INPUTS"):
    ANALYSIS = os.path.join(os.path.abspath(os.environ["GEN_EXPLORER_INPUTS"]), "analysis")
elif os.path.basename(_PARENT) == "analysis" and os.path.isdir(os.path.join(os.path.dirname(_PARENT), "legacy")):
    ANALYSIS = _PARENT                                   # the code-modernise workspace
else:
    ANALYSIS = os.path.join(HERE, "inputs", "analysis")  # a clone of the explorer repo
WORKSPACE = os.path.dirname(ANALYSIS)                   # holds analysis/ and legacy/


def source_path(rel):
    """A module path as the slice settings give it: "explorer/x.py" is in this folder, "sample_orders/x.py" in ANALYSIS."""
    if rel.startswith("explorer/"):
        return os.path.join(HERE, rel[len("explorer/"):])
    return os.path.join(ANALYSIS, rel)

"""Build the attribute usage data of the explorer: where each entity type attribute is used. No network access.

Run from the workspace root (code-modernise):  python -I analysis/explorer/build_attribute_usage.py [slice]
build_erd_data.py also calls it after it writes erd.json.
Reads analysis/explorer/data/<slice>/blocks/*.json (the views and the PAD source lines of each block) and
analysis/explorer/data/<slice>/erd.json (the entity types and their attributes).
Writes analysis/explorer/data/<slice>/attribute_usage.json for code.html and erd.html. In the file,
entities.<ENTITY>.<ATTRIBUTE> is a list of uses [block, line, kind, view]: block indexes "blocks", kind indexes
"kinds" and view indexes "views" (the view name; "" is an entity action view with no name).

The script reads the source lines, not the statement tree: the tree splits some long USE statements.
The lines of one statement have the same statement number. A reference "<view> <entity> <attribute>" (for
example "import_dest body_shape code") resolves to the views of the block. "<entity> <attribute>" resolves to an
entity action view with no name, or to the ERD (after DESIRED, THAT or CURRENT in a WHERE). In a CREATE or an
UPDATE, "SET <attribute> TO" is an attribute of the created or updated entity type.

Kinds of use:
  test  IF, ELSE IF, WHILE, UNTIL, CASE OF, and the WHERE of READ, READ EACH and SUMMARIZE
  set   the target of SET (also in CREATE and UPDATE), the target of MOVE, the INTO of SUMMARIZE
  read  READ, READ EACH or SUMMARIZE fills an entity action view: each attribute of the view; also SORTED BY
  in    USE ... WHICH IMPORTS (and SET ... USING): an attribute of a view of this block that goes to the called block
  out   USE ... WHICH EXPORTS: an attribute of a view of this block that the called block sets
  use   any other reference: the source of SET, the source of MOVE, FOR and other statements
Not covered: MAKE (screen display attributes), NOTE text, work sets (only entity types count), group views as
a whole in a USE (their member views count when a USE names them), and references that a line break splits.
"""

import bisect
import datetime
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from slices import pick  # noqa: E402  the slices (slices.py)
KINDS = ["test", "set", "read", "in", "out", "use"]
LINE = re.compile(r"^\s*(\d+)(.*)$")
WORD = re.compile(r"[a-z][a-z0-9_#@$]*")
# A PAD literal does not escape a quote inside it: "supplied "" is the text 'supplied "'. A literal ends at quotes before a delimiter.
STRING = re.compile(r'"[^"]*"+(?=[\s,)]|$)')
PASS = re.compile(r"\b(Entity|Work|Group) View (\S+)(?:[ \t]+([a-z][\w#@$]*))?\s+(TO|FROM)\b")
SKIP = ("NOTE", "MAKE ", "EXIT STATE", "COMMAND IS", "ESCAPE", "NEXT", "OPEN ", "CLOSE ", "ENABLE ", "DISABLE ")


def statements(lines):
    """Yield (head marker, [(line number, text)]) for each statement. A marker is "+->", "+>", "+--" or ""."""
    cur, num = None, None
    for i, raw in enumerate(lines, 1):
        m = LINE.match(raw)
        if not m:
            continue
        rest = m.group(2)
        if re.match(r"\s*<-+", rest):
            continue
        body = re.sub(r"^[\s!]*", "", rest)
        if body.startswith("..."):
            body = body[3:].lstrip()
        mark = ""
        for p, mk in (("+->", "+->"), ("+=>", "+->"), ("+>", "+>")):
            if body.startswith(p):
                mark, body = mk, body[len(p):].strip()
                break
        else:
            if body.startswith("+-"):
                mark, body = "+--", body.lstrip("+-").strip()
        if mark or m.group(1) != num or cur is None:
            if cur:
                yield cur
            cur, num = (mark, m.group(1), [(i, body)]), m.group(1)
        else:
            cur[2].append((i, body))
    if cur:
        yield cur


class Block:
    def __init__(self, d, erd_attrs):
        self.d = d
        self.erd = erd_attrs
        self.views = {}
        for v in d["views"]:
            if v["type"] in ("Entity", "Work"):
                self.views[(v["view"], v["of"])] = v
        self.names = {k[0] for k in self.views if k[0]}

    def view(self, name, of):
        return self.views.get((name, of))

    def scan(self, text):
        """Yield (start, entity, attribute, view) for each attribute reference, and ("view", start, view) for a view."""
        toks = [(m.start(), m.group()) for m in WORD.finditer(text)]
        i = 0
        while i < len(toks):
            t = [x[1] for x in toks[i:i + 3]]
            v = self.view(t[0], t[1]) if len(t) > 1 and t[0] in self.names else None
            if v:
                if len(t) > 2 and any(a["name"] == t[2] for a in v["attrs"]):
                    yield ("attr", toks[i][0], v, t[2])
                    i += 3
                else:
                    yield ("view", toks[i][0], v, None)
                    i += 2
                continue
            v = self.view("", t[0])
            if v and len(t) > 1 and any(a["name"] == t[1] for a in v["attrs"]):
                yield ("attr", toks[i][0], v, t[1])
                i += 2
                continue
            if len(t) > 1 and t[1].upper() in self.erd.get(t[0].upper(), ()):
                yield ("attr", toks[i][0], {"view": "", "of": t[0], "type": "Entity"}, t[1])
                i += 2
                continue
            if v:
                yield ("view", toks[i][0], v, None)
            i += 1


def build(slice_):
    data = os.path.join(HERE, "data", slice_)
    erd = json.load(open(os.path.join(data, "erd.json"), encoding="utf-8"))
    erd_attrs = {e["name"]: {a["name"] for a in e["attributes"]} for e in erd["entities"]}
    files = sorted(glob.glob(os.path.join(data, "blocks", "*.json")))
    blocks = {}
    for f in files:
        d = json.load(open(f, encoding="utf-8"))
        blocks[d["id"]] = d
    ids = sorted(blocks)
    bidx = {b: i for i, b in enumerate(ids)}
    uses = {}
    view_names = {}
    not_in_erd = set()
    stats = {k: 0 for k in KINDS}

    for bid in ids:
        d = blocks[bid]
        blk = Block(d, erd_attrs)
        calls = {}
        for c in d["calls"]:
            calls.setdefault(c["line"], c["target"])
        seen = set()

        def add(view, attr, line, kind):
            if view.get("type") != "Entity":
                return
            ent = view["of"].upper()
            key = (ent, attr.upper(), line, kind)
            if key in seen:
                return
            seen.add(key)
            if ent not in erd_attrs:
                not_in_erd.add(ent)
            uses.setdefault(ent, {}).setdefault(attr.upper(), []).append(
                [bidx[bid], line, KINDS.index(kind), view_names.setdefault(view["view"], len(view_names))])
            stats[kind] += 1

        ctx = []  # (statement number, view) of the open CREATE and UPDATE statements
        for mark, num, parts in statements(d["lines"]):
            if mark in ("+>", "+--") and ctx and ctx[-1][0] == num:
                ctx.pop()
            text = "\n".join(p[1] for p in parts)
            starts = []
            pos = 0
            for _, t in parts:
                starts.append(pos)
                pos += len(t) + 1
            line_at = lambda off: parts[bisect.bisect_right(starts, off) - 1][0]
            clean = STRING.sub(lambda m: " " * len(m.group()), text)
            first = parts[0][0]

            def refs(lo=0, hi=None, kind="use", views=False):
                for k, off, v, a in blk.scan(clean[lo:hi] if hi is not None else clean[lo:]):
                    if k == "attr":
                        add(v, a, line_at(lo + off), kind)
                    elif views:
                        yield v, line_at(lo + off)

            def run(*a, **k):
                for _ in refs(*a, **k):
                    pass

            head = clean.split(None, 1)[0] if clean.strip() else ""
            if not clean.strip() or clean.startswith(SKIP):
                continue
            if re.match(r"(IF|ELSE IF|WHILE|UNTIL|CASE)\b", clean):
                run(kind="test")
            elif re.match(r"(READ|SUMMARIZE)\b", clean):
                w = re.search(r"\bWHERE\b", clean)
                end = w.start() if w else len(clean)
                cut = re.search(r"\b(SORTED BY|TARGETING|PLACING)\b", clean[:end])
                hend = cut.start() if cut else end
                for v, ln in refs(0, hend, "read", views=True):
                    if v["section"] == "Entity Actions":
                        for a in v["attrs"]:
                            add(v, a["name"], ln, "read")
                if cut:
                    into = re.search(r"\bINTO\b", clean[hend:end])
                    if into:
                        run(hend, hend + into.start(), "read")
                        run(hend + into.start(), end, "set")
                    else:
                        run(hend, end, "read")
                if w:
                    run(w.start(), None, "test")
            elif re.match(r"(CREATE|UPDATE)\b", clean):
                for v, _ in refs(0, None, views=True):
                    ctx.append((num, v))
                    break
            elif head == "SET":
                using = re.search(r"\bUSING\b", clean)
                to = re.search(r"\bTO\b", clean)
                sep = using if using and (not to or using.start() < to.start()) else to
                if not sep:
                    run()
                    continue
                target = clean[3:sep.start()].split()
                if len(target) == 1 and ctx:
                    v = ctx[-1][1]
                    if any(a["name"] == target[0] for a in v["attrs"]):
                        add(v, target[0], first, "set")
                else:
                    run(0, sep.start(), "set")
                if sep is using:
                    passed(blk, blocks, calls.get(first), clean, line_at, add, sep.start())
                else:
                    run(sep.end(), None, "use")
            elif head == "MOVE":
                vs = list(refs(0, None, views=True))
                if len(vs) == 2:
                    (src, ln), (dst, _) = vs
                    common = {a["name"] for a in src["attrs"]} & {a["name"] for a in dst["attrs"]}
                    for a in sorted(common):
                        add(src, a, ln, "use")
                        add(dst, a, ln, "set")
            elif head == "USE":
                passed(blk, blocks, calls.get(first), clean, line_at, add, 0)
            else:
                run()

    out = {
        "slice": slice_,
        "built": datetime.datetime.now().isoformat(timespec="seconds"),
        "source": "build_attribute_usage.py, from the block files of the slice (views and PAD source lines)",
        "kinds": KINDS,
        "blocks": ids,
        "views": list(view_names),
        "entities": uses,
    }
    path = os.path.join(data, "attribute_usage.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    n_attr = sum(len(v) for v in uses.values())
    print(f"{slice_}: {sum(stats.values())} uses of {n_attr} attributes of {len(uses)} entity types in {len(ids)} blocks "
          f"({', '.join(f'{k} {stats[k]}' for k in KINDS)}). Entity types not in erd.json: {len(not_in_erd)}. "
          f"{os.path.getsize(path) // 1024} KB")


def passed(blk, blocks, target, clean, line_at, add, lo):
    """The views of this block in USE ... WHICH IMPORTS (kind "in") and WHICH EXPORTS (kind "out")."""
    callee = blocks.get(target)
    ex = re.search(r"\bWHICH EXPORTS:", clean[lo:])
    for m in PASS.finditer(clean, lo):
        if m.group(1) != "Entity":
            continue
        name, of = (m.group(2), m.group(3)) if m.group(3) else ("", m.group(2))
        v = blk.view(name, of)
        if not v:
            continue
        out = bool(ex) and m.start() >= lo + ex.start()
        attrs = [a["name"] for a in v["attrs"]]
        # The called view: the next view after TO or FROM. Gen passes the attributes that both views have.
        if callee:
            cm = re.match(r"\s*Entity View (\S+)(?:[ \t]+([a-z][\w#@$]*))?", clean[m.end():])
            if cm:
                cn, co = (cm.group(1), cm.group(2)) if cm.group(2) else ("", cm.group(1))
                cv = next((x for x in callee["views"] if x["view"] == cn and x["of"] == co
                           and x["section"] == ("Exports" if out else "Imports")), None)
                if cv:
                    have = {a["name"] for a in cv["attrs"]}
                    attrs = [a for a in attrs if a in have]
        for a in attrs:
            add(v, a, line_at(m.start()), "out" if out else "in")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    for s in pick(sys.argv[1:]):
        build(s)


if __name__ == "__main__":
    main()

"""Make erd-vsdx-template.json: the Visio parts that the ERD page (erd.js) copies into each .vsdx export.

Run once on a PC with Visio:  python -I analysis/explorer/make_vsdx_template.py
Visio (COM, invisible) draws two boxes and a glued dynamic connector, and saves the drawing. The script keeps
the parts that do not depend on the diagram: the document (style sheets), the window settings (Visio does not
open a file without them), the "Dynamic connector" master and its relationships. erd.js writes the page
itself, so the export needs no Visio at run time.
Needs pywin32. Visio.InvisibleApp hangs on Page.Drop, so the script uses AutoConnect for the connector.
The Visio process can stay alive after Quit and keep the output pipe open: send the output to a file, not to
a pipe, and stop VISIO.EXE after the run if it is still there.
"""

import datetime
import json
import os
import sys
import tempfile
import zipfile

import win32com.client

HERE = os.path.dirname(os.path.abspath(__file__))
KEEP = ["visio/document.xml", "visio/windows.xml", "visio/masters/masters.xml", "visio/masters/master1.xml", "visio/masters/_rels/masters.xml.rels"]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ref = os.path.join(tempfile.gettempdir(), "erd-vsdx-reference.vsdx")
    v = win32com.client.Dispatch("Visio.InvisibleApp")
    v.AlertResponse = 7   # answer "No" to any dialog box
    try:
        version = v.Version
        doc = v.Documents.Add("")
        page = doc.Pages(1)
        a = page.DrawRectangle(1, 6, 3, 7)
        b = page.DrawRectangle(5, 3, 7, 4)
        a.AutoConnect(b, 0)   # visAutoConnectDirNone: a glued dynamic connector
        doc.SaveAs(ref)
        doc.Close()
    finally:
        v.Quit()
    with zipfile.ZipFile(ref) as z:
        parts = {name: z.read(name).decode("utf-8") for name in KEEP}
    out = {"made": datetime.date.today().isoformat(), "visio": version, "script": "analysis/explorer/make_vsdx_template.py",
           "note": "Parts of a drawing that Visio saved. erd.js adds the page, the package parts and the document properties.",
           "parts": parts}
    path = os.path.join(HERE, "erd-vsdx-template.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"Visio {version}: wrote {path} ({os.path.getsize(path) // 1024} KB)", flush=True)


if __name__ == "__main__":
    main()
    os._exit(0)   # the COM release can hang at interpreter exit

#!/usr/bin/env python3
"""Persistent circuitgen worker: JSON jobs on stdin, one result line each."""
import json, sys, time
from circuitgen import from_netlist
print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    line = line.strip()
    if not line: continue
    try: job = json.loads(line)
    except Exception: continue
    t = time.time()
    try:
        data = json.load(open(job["raw"]))
        raw = data.get("raw", data) if isinstance(data, dict) else data
        res = from_netlist(raw, output=None, optimize=bool(job.get("optimize", False)))
        if job.get("svgFile"):
            open(job["svgFile"], "w", encoding="utf-8").write(res.svg)
        print(json.dumps({"id": job["id"], "ok": True, "ms": int((time.time()-t)*1000)}), flush=True)
    except Exception as e:
        print(json.dumps({"id": job["id"], "ok": False, "ms": int((time.time()-t)*1000),
                          "error": f"{type(e).__name__}: {str(e)[:700]}"}), flush=True)

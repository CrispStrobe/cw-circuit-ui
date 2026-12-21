#!/usr/bin/env python3
"""Persistent schematizer worker: JSON jobs on stdin, one JSON result per line."""
import json
import sys
import time
from schematizer import render

print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        job = json.loads(line)
    except Exception:
        continue
    t = time.time()
    try:
        render(job["netlist"], tool="kicad9", filepath=job["out_dir"],
               top_name="circuit", format="kicad", seed=1, progress=False)
        res = {"id": job["id"], "ok": True, "ms": int((time.time() - t) * 1000)}
    except Exception as e:
        res = {"id": job["id"], "ok": False, "ms": int((time.time() - t) * 1000),
               "error": str(e)[:800]}
    print(json.dumps(res), flush=True)

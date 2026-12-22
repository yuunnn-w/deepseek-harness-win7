# Runs inside bundled CPython: python.exe -I -B py_probe.py <outDir> <kitDir> <installDir>
# Must pass when PATH contains ONLY C:\Windows\System32;C:\Windows (no system Python/Node/Git/pwsh).
import ctypes
import json
import lzma
import os
import pathlib
import shutil
import sqlite3
import ssl
import sys
import tempfile

out_dir = pathlib.Path(sys.argv[1])
kit_dir = pathlib.Path(sys.argv[2])
install_dir = pathlib.Path(sys.argv[3]).resolve()
out_dir.mkdir(parents=True, exist_ok=True)
in_dir = out_dir.parent / "in"
in_dir.mkdir(parents=True, exist_ok=True)

res = {
    "pythonVersion": sys.version.split()[0],
    "executable": sys.executable,
}

exe_norm = os.path.normcase(str(pathlib.Path(sys.executable).resolve()))
inst_norm = os.path.normcase(str(install_dir))
res["executableInInstall"] = exe_norm.startswith(inst_norm)
assert res["executableInInstall"], "python.exe was not the bundled binary inside the install dir"

ppid = os.getppid()
assert isinstance(ppid, int) and ppid > 0, "invalid os.getppid(): %r" % (ppid,)
res["getppid"] = ppid

base = pathlib.Path(tempfile.mkdtemp(prefix="dsh_win7_py_"))
a_dir = base / "a"
b_dir = base / "b"
(a_dir / "sub").mkdir(parents=True)
b_dir.mkdir(parents=True)

res["relpath"] = os.path.relpath(str(b_dir), str(a_dir))
src = a_dir / "sub" / "hello.txt"
src.write_text("dsh-win7-copy-payload", encoding="utf-8")
dst = b_dir / "hello_copy.txt"
shutil.copyfile(str(src), str(dst))
assert dst.read_text(encoding="utf-8") == "dsh-win7-copy-payload"
res["copyfile"] = "ok"

# Multi-directory AddDllDirectory / RemoveDllDirectory semantics with ctypes bare-name LoadLibraryExW.
dir_a = base / "dir_a"
dir_b = base / "dir_b"
dir_a.mkdir()
dir_b.mkdir()
kit_bin = kit_dir / "win7fixups.dll"
shutil.copyfile(str(kit_bin), str(dir_a / "dsh_probe_lib_a.dll"))
shutil.copyfile(str(kit_bin), str(dir_b / "dsh_probe_lib_b.dll"))
shutil.copyfile(str(kit_bin), str(dir_b / "dsh_probe_after_remove.dll"))

cookie_a = os.add_dll_directory(str(dir_a))
cookie_b = os.add_dll_directory(str(dir_b))
try:
    la = ctypes.CDLL("dsh_probe_lib_a.dll")
    lb = ctypes.CDLL("dsh_probe_lib_b.dll")
    assert la.DshCompatVersion() == 1 and lb.DshCompatVersion() == 1
finally:
    # Remove B (most recent) first; A must still be active and B must no longer be searched.
    cookie_b.close()

la2 = ctypes.CDLL("dsh_probe_lib_a.dll")
assert la2.DshCompatVersion() == 1
removed_ok = False
try:
    ctypes.CDLL("dsh_probe_after_remove.dll")
except OSError:
    removed_ok = True
assert removed_ok, "LoadLibraryExW still found a DLL in a directory after RemoveDllDirectory"
cookie_a.close()
shutil.rmtree(base, ignore_errors=True)
res["dllDirectories"] = "lifo-remove-restore-ok"

import numpy as np
import pandas as pd
from PIL import Image
import lxml.etree as ET
import docx
import openpyxl
import pptx

arr = np.arange(12).reshape(3, 4) * 2 + 1
df = pd.DataFrame({"a": arr[:, 0], "b": arr[:, 1]})
assert int(df["a"].sum()) == 27
assert (arr ** 2).sum() == int(np.sum(arr * arr))
img = Image.new("RGB", (8, 8), (10, 20, 30))
assert img.size == (8, 8)
assert ET.fromstring("<r><x>42</x></r>").find("x").text == "42"

doc_path = in_dir / "sample.docx"
doc = docx.Document()
doc.add_heading("DSH Win7 Office Test", level=1)
doc.add_paragraph("Generated on Windows 7 by bundled CPython for LibreOffice PDF conversion.")
doc.save(str(doc_path))
loaded = docx.Document(str(doc_path))
assert "Office Test" in loaded.paragraphs[0].text

wb = openpyxl.Workbook()
wb.active["A1"] = 41
wb.active["A2"] = "=A1+1"
wb_path = in_dir / "sample.xlsx"
wb.save(str(wb_path))
assert openpyxl.load_workbook(str(wb_path)).active["A1"].value == 41

ppt = pptx.Presentation()
ppt.slides.add_slide(ppt.slide_layouts[5])
ppt_path = in_dir / "sample.pptx"
ppt.save(str(ppt_path))

con = sqlite3.connect(":memory:")
assert con.execute("select 6*7").fetchone()[0] == 42
comp = lzma.compress(b"dsh-win7-lzma")
assert lzma.decompress(comp) == b"dsh-win7-lzma"
res["sslVersion"] = ssl.OPENSSL_VERSION
res["numpy"] = np.__version__
res["pandas"] = pd.__version__
res["officeFixture"] = str(doc_path)

(out_dir / "py-result.json").write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
print("PY_WIN7_PROBE_OK " + json.dumps(res, ensure_ascii=False), flush=True)
(out_dir / "py-ready.flag").write_text("ready", encoding="ascii")
sys.stdout.flush()
sys.stderr.flush()
# Brief hold so the PowerShell harness can also inspect external Process.Modules paths.
import time
time.sleep(3)
(out_dir / "py-done.flag").write_text("done", encoding="ascii")

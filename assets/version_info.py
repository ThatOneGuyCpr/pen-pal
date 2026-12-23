"""Writes the version details Windows shows under a program's Properties, for PyInstaller's --version-file.
A program with no name, maker or version looks more suspicious to antivirus programs than one that says what it is.

Usage: python assets/version_info.py OUTPUT"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import server  # noqa: E402

v = tuple(int(x) for x in server.APP_VERSION.split("."))
v = (v + (0, 0, 0, 0))[:4]
fields = [("CompanyName", "ThatOneGuyCpr"), ("FileDescription", "Pen Pal, a poetry submission tracker"), ("FileVersion", server.APP_VERSION),
          ("InternalName", "PenPal"), ("LegalCopyright", "github.com/ThatOneGuyCpr/pen-pal"), ("OriginalFilename", "PenPal.exe"),
          ("ProductName", "Pen Pal"), ("ProductVersion", server.APP_VERSION)]
with open(sys.argv[1], "w", encoding="utf-8") as f:
    f.write("VSVersionInfo(ffi=FixedFileInfo(filevers=%r, prodvers=%r, mask=0x3f, flags=0x0, OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)),\n"
            "  kids=[StringFileInfo([StringTable('040904B0', [%s])]), VarFileInfo([VarStruct('Translation', [1033, 1200])])])\n"
            % (v, v, ", ".join("StringStruct(%r, %r)" % x for x in fields)))

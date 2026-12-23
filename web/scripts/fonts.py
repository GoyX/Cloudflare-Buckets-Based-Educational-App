"""
Makes the app's font files small: only the characters Arabic, Persian, Kurdish, English and western European
writing need. The letters themselves are unchanged. The results are committed, so this runs only when a font changes.

    pip install fonttools brotli
    python scripts/fonts.py ../src/public/fonts        (or any folder with the full @fontsource files)
"""
import os, re, sys
from fontTools import subset
from fontTools.ttLib.tables import otTables

ARABIC = "U+0600-061C,U+061E-0655,U+0660-0671,U+067E,U+0686,U+0695,U+0698,U+06A4,U+06A9,U+06AF,U+06B5,U+06BE,U+06C1,U+06C6,U+06CC,U+06CE,U+06D2,U+06D4,U+06D5,U+06F0-06F9,U+200C-200F,U+2010-2011,U+25CC,U+FDF2,U+FDFC"
LATIN = "U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+2000-200B,U+2013-2014,U+2018-201A,U+201C-201E,U+2022,U+2026,U+2039-203A,U+2044,U+20AC,U+2122,U+2190-2193,U+2212,U+2215"
FAMILIES = {"ibm-plex-sans-arabic": "IBM Plex Sans Arabic", "readex-pro": "Readex Pro"}

def keep_arabic(font):
    """The full font switches digit kerning off inside Arabic text by an entry that becomes empty, and is then dropped. Without it "24" moves."""
    table = font["GPOS"].table if "GPOS" in font else None
    if table is None or any(r.ScriptTag == "arab" for r in table.ScriptList.ScriptRecord):
        return
    empty = otTables.DefaultLangSys()
    empty.LookupOrder, empty.ReqFeatureIndex, empty.FeatureIndex, empty.FeatureCount = None, 0xFFFF, [], 0
    record = otTables.ScriptRecord()
    record.ScriptTag, record.Script = "arab", otTables.Script()
    record.Script.DefaultLangSys, record.Script.LangSysRecord, record.Script.LangSysCount = empty, [], 0
    table.ScriptList.ScriptRecord = sorted([*table.ScriptList.ScriptRecord, record], key=lambda r: r.ScriptTag)
    table.ScriptList.ScriptCount = len(table.ScriptList.ScriptRecord)


here = os.path.dirname(__file__)
source, out = sys.argv[1], os.path.join(here, "..", "public", "fonts", "v2")
os.makedirs(out, exist_ok=True)
css = ["/* Written by scripts/fonts.py from @fontsource files (SIL OFL 1.1, licences in /fonts). */"]
for name in sorted(os.listdir(source)):
    match = re.match(r"(.+)-(arabic|latin)-(\d+)-normal\.woff2$", name)
    if not match:
        continue
    family, script, weight = match.groups()
    options = subset.Options(flavor="woff2", hinting=False, name_IDs=[0, 1, 2, 13, 14])
    options.layout_features = ["*"] if script == "arabic" else ["kern", "liga", "calt", "ccmp", "locl", "mark", "mkmk", "tnum", "lnum"]
    wanted = ARABIC if script == "arabic" else LATIN
    font = subset.load_font(os.path.join(source, name), options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(wanted))
    subsetter.subset(font)
    keep_arabic(font)
    subset.save_font(font, os.path.join(out, name), options)
    css.append(f"@font-face {{ font-family: '{FAMILIES[family]}'; font-style: normal; font-display: swap; font-weight: {weight}; src: url(/fonts/v2/{name}) format('woff2'); unicode-range: {wanted}; }}")
    print(name, os.path.getsize(os.path.join(source, name)), "->", os.path.getsize(os.path.join(out, name)))
open(os.path.join(here, "..", "ui", "styles", "fonts.css"), "w").write("\n".join(css) + "\n")

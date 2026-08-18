import re, os, sys
sys.stdout.reconfigure(encoding="utf-8")
EMOJI = re.compile(r"[\U0001F300-\U0001FAFF☀-⟿\U0001F000-\U0001F2FF]")
for root, _, files in os.walk("src"):
    for f in files:
        if not (f.endswith(".tsx") or f.endswith(".ts")): continue
        p = os.path.join(root, f).replace("\\", "/")
        with open(p, "r", encoding="utf-8") as fh:
            for i, line in enumerate(fh, 1):
                if EMOJI.search(line):
                    print(f"{p}:{i}:{line.rstrip()[:200]}")

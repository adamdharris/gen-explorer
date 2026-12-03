import re

ROUTINE = re.compile(r"^(initiali[sz]ation|move standard|set local|set export|validate imports?|escape|exit state)", re.I)
HISTORY = re.compile(r"REL=\d+[.\d]*[.,]VER=\d+|VER=\d+,REV=\d+|CHG=[A-Z]?\d+,[A-Z]+,\d{6,8}")

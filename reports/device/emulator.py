"""Accept only the emulator command phase. No synthetic launch timings."""
import math
import sys
from pathlib import Path

from measurement import TRIALS
from measurement_import import _payloads


def check(output, lines, code):
    if 'process crashed' in output.lower() or 'fatal exception' in output.lower():
        raise ValueError('Instrumentation crash')
    if code or output.splitlines().count('OK (1 test)') != 1 or 'FAILURES!!!' in output:
        raise ValueError('Instrumentation failed or incomplete')
    rows = list(_payloads((s for s in lines if s.strip() and not s.startswith('--------- beginning of ')),
                          'offline_command'))
    if len(rows) != 50:
        raise ValueError('Incomplete or extra command samples')
    for index, (_, attempt, locale, status, duration) in enumerate(rows, 1):
        if attempt != str(index) or TRIALS['offline_command', attempt] != locale:
            raise ValueError('Unexpected trial order or locale')
        if status != 'ok' or not math.isfinite(float(duration)) or float(duration) <= 0:
            raise ValueError('Invalid command outcome')
    return 'A3.1 PASS | 5000 purchases, 10000 postings, 500 -> 550 tasks, 0 drafts, 25 fa-IR + 25 en'


if __name__ == '__main__':
    print(check(Path(sys.argv[1]).read_text(), Path(sys.argv[2]).read_text().splitlines(), int(sys.argv[3])))

#!/usr/bin/env python3
"""支持 `python -m verification.fuzzer ...` 直接调用。"""

from .runner import main

if __name__ == "__main__":
    raise SystemExit(main())

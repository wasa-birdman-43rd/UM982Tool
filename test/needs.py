"""Windowsでは動かせない試験の印．

付けてよいのは，Windowsに，その機能がないときだけ．理由は「Windowsにない機能：」で始める．
tools/check.py --windows は，この形のskipだけを認めて，一覧に出す．ほかのskipは失敗にする．Linuxでは，どれも動く．
"""

import os
import unittest

WINDOWS = os.name == 'nt'
ABSENT = 'Windowsにない機能：'

needs_pty = unittest.skipIf(WINDOWS, ABSENT + '擬似端末（pty，termios，fcntl）')

"""シリアル通信．読む側は別のスレッドで動き，画面が重くても取りこぼさない．

約束は docs/CONTRACT.md の第8節．受信文字列の中身は読まない（解析は web/core.js だけに置く）．
どの関数も，別々のスレッドから同時に呼ばれる．
骨組み：形だけを返す．中身は担当Bが作る．
"""

import time

BAUDS = (115200, 460800, 230400, 921600, 57600, 38400, 19200, 9600)  # 自動判定で試す順
MAX_LINES = 20000
MAX_LINE = 20000  # 改行が来ないとき，ここで1行として区切る[バイト]


def now_ms():
    """単調に進む時計[ms]．行の到着時刻とnowは，どちらもこれで測る．"""
    return time.monotonic() * 1000


class Link:
    """1つのポート．どの関数も例外を出さず，errorに画面へそのまま出せる日本語を入れる．"""

    GGA_KEEP = 10  # 秒．これより前に届いたGGAは，last_ggaで返さない（試験では縮める）

    def __init__(self, maxlines=MAX_LINES):
        self.maxlines = maxlines

    def ports(self):
        """[{device, name, id}]．idは 'VID:PID:シリアル番号'（なければ ''）．開き直すときも，ここから探す．"""
        return []

    def open(self, port, baud):
        """開く．baudは整数か 'auto'．返すもの {ok, baud, error}．開いていれば先に閉じる．

        戻るまでの間，poll()のstateは 'opening'．close()が来たら1秒以内にやめる．
        """
        return {'ok': False, 'baud': None, 'error': '未実装'}

    def close(self):
        """閉じる．記録も終える．{ok, error}"""
        return {'ok': True, 'error': ''}

    def write(self, data):
        """bytesをそのまま送る．{ok, error}．1回ぶんを，ほかのwriteに割り込ませない．"""
        return {'ok': False, 'error': '未実装'}

    def poll(self):
        """今の状態と，前に呼んでから届いた行．opensは開いた回数で，開き直しでも1増える．

        開き直しの前と後の行は，1回に混ぜない．前の行が残っていれば，それだけを state 'lost' と前のopensで返す．
        """
        return {
            'state': 'closed', 'opens': 0, 'port': None, 'baud': None, 'lines': [], 't': [], 'now': now_ms(),
            'dropped': 0, 'error': '', 'rec': {'on': False, 'path': '', 'bytes': 0},
        }

    def record(self, on, folder=None):
        """記録の開始と停止．受信したままのバイト列を書く．{ok, path, bytes, error}"""
        return {'ok': False, 'path': '', 'bytes': 0, 'error': '未実装'}

    @property
    def last_gga(self):
        """最後に届いたGGAの行（bytes，改行なし）．ないとき，古いときはNone．配信局へ送るため．"""
        return None

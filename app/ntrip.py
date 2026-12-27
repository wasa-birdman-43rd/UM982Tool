"""補正データの受信．NTRIP，2台目のシリアル，ファイルから受け取り，そのまま基板へ渡す．

約束は docs/CONTRACT.md の第9節．RTCMの番号とCRCは読まない（監視は web/rtcm.js だけに置く）．
見るのは，枠の切れ目を知るための 0xD3 と長さの欄だけ．
骨組み：形だけを返す．中身は担当Dが作る．
"""


class Corr:
    """補正データの経路．

    sink: 受け取ったbytesを，枠の切れ目までまとめて渡す関数．{ok, error} を返す（Link.write）．画面を待たずに呼ぶ．
    gga:  配信局へ送るGGAの行を返す関数．bytesかNone．
    """

    ANSWER = 10  # 秒．つないでから最初の返事を待つ時間（試験では縮める）
    SILENCE = 30  # 秒．配信局から1バイトも来なければ切る時間（試験では縮める）

    def __init__(self, sink, gga):
        self._sink = sink
        self._gga = gga

    def open(self, config):
        """受信を始める．待たずに戻り，結果はpoll()のstateで分かる．{ok, error}"""
        return {'ok': False, 'error': '未実装'}

    def close(self):
        """やめる．{ok, error}"""
        return {'ok': True, 'error': ''}

    def list(self, config):
        """配信局の一覧．最大10秒待つ．{ok, error, list}"""
        return {'ok': False, 'error': '未実装', 'list': []}

    def poll(self):
        """(状態, 前に呼んでから受け取った [(到着時刻[ms], bytes), …])．時刻はlink.pyのnow_ms()"""
        state = {
            'state': 'closed', 'kind': None, 'name': '', 'bytes': 0, 'sent': 0,
            'rate': 0.0, 'age': None, 'sent_age': None, 'error': '',
        }  # fmt: skip
        return state, []

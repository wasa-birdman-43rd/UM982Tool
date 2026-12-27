"""試験用の配信局．127.0.0.1だけで待ち，正しいRTCMを流す．約束は docs/CONTRACT.md の第12節．

    python test/caster.py --port 0 --mode ok --version 1 --user u --password p --period 1

最初の1行に READY 127.0.0.1:ポート を出す．骨組み：中身は担当Dが作る．
"""

MOUNT = 'TEST'
STATION = (35.32, 136.28, 130.0)  # 1005で流す基準局の緯度，経度[°]，楕円体高[m]．擬似UM982から約4.1 km
MODES = ('ok', 'garbled', 'cut', 'broken', 'mute')


class Caster:
    """with Caster() as c: の形でも使える．

    mode     ok 正常，garbled 一覧が文字化け，cut 3秒ごとに切断，broken 途中で切れたRTCMが混ざる，mute 返事なし
    version  1 なら ICY 200 OK，2 なら HTTP/1.1 200 OK と chunked
    user     指定すると認証が要る．合わなければ 401
    period   RTCMの間隔[s]．試験では短くする
    """

    def __init__(self, port=0, mode='ok', version=1, user=None, password=None, period=1.0):
        self.port = port
        self.requests = []  # 来た要求．{'path': '/TEST', 'headers': {小文字の名前: 値}, 'gga': [bytes]}
        self.sent = b''  # 送ったRTCM全部

    def start(self):
        """待ち始めて，ポート番号を返す．"""
        raise NotImplementedError

    def stop(self):
        pass

    def __enter__(self):
        self.start()
        return self

    def __exit__(self, *_):
        self.stop()


if __name__ == '__main__':
    raise SystemExit('未実装')

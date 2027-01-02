"""起動したexeのプロセスと窓を調べ，動かす道具．_rig.py が使う．標準ライブラリだけで動く．

`exe.win('名前', …)` で，下の `_` で始まらない関数を呼べる．足りない操作は，Windows に関数を足す．
相手は，最後に follow(pid) で追い始めたプロセスと，その子孫．親が先に終わっても，残った子を見失わない．
子孫は，親の番号でたどる．WebView2だけは，起動の命令にある，頼んだexeの番号でもたどる（_host）．
Linuxでは，プロセスの側だけが動く（台を手元で確かめるため）．
"""

import ctypes
import os
import re
import signal
import struct
import threading
import time
import zlib
from pathlib import Path

TITLE = 'UM-center'
WEBVIEW = 'msedgewebview2.exe'
ANSWER = 5000  # ms．入力欄の文字の読み書きで，相手の窓の返事を待つ長さ．返事が要るのは，ほかに children() の title と，answer()


class Processes:
    """プロセスの側．OSごとの中身は _snapshot，_state，_usage，_command，_stop，owner．"""

    def __init__(self):
        self._runs = []  # 追っているもの．[{pid: 作られた時刻}, …]．番号は使い回されるので，時刻と組で見分ける
        self._strangers = set()  # 親の番号は合うが，その番号を使い回した別のものの子．[(何番目に追ったか, pid, 作られた時刻)]．前に追ったものの番号を，次のものが使い回すので，分けて覚える
        self._names = {}  # 追っているものの名前．{(pid, 作られた時刻): 名前}．終わったあとに，何だったかを書くため
        self._missed = []  # _keep が一覧を読めなかった訳
        self._lock = threading.Lock()
        threading.Thread(target=self._keep, daemon=True).start()

    def _keep(self):
        while True:  # 途中で親が終わっても子をたどれるように，こまめに見る
            time.sleep(0.2)
            try:
                with self._lock:
                    self._look()
            except OSError as error:  # 次の回で見る．操作の側で読めなかったときは，そこで失敗になる
                self._missed.append(str(error))

    def _look(self):
        """子孫を足す．返すのは，今あるもの全部 {pid: (親, 名前)}．"""
        now = self._snapshot()
        for number, run in enumerate(self._runs):
            more = True
            while more:
                more, odd = {}, set()
                for pid, (parent, name) in now.items():
                    if parent not in run:
                        parent = self._host(pid, name)
                    if parent not in run:
                        continue
                    born = self._born(pid)
                    if born is None or born == run.get(pid) or (number, pid, born) in self._strangers:  # runにあっても，時刻が違えば，先に終わった子の番号を，次の子が使い回したもの
                        continue
                    holder = self._born(parent) if parent in now else None
                    if born >= run[parent] and holder in (None, run[parent]):
                        more[pid] = born
                    else:
                        odd.add((number, pid, born))
                run.update(more)
            self._strangers |= odd  # 足すものがなくなってから決める．途中では，使い回した番号の時刻がまだ古く，その子を別のものと取り違える
            for pid, born in run.items():
                if pid in now:
                    self._names.setdefault((pid, born), now[pid][1])
        return now

    def _born(self, pid):
        return self._state(pid)[0]

    def _host(self, pid, name):
        """WebView2を頼んだexeの番号．ほかのプロセスや，書いていないときは None．

        exeとWebView2の間のプロセスが，_keep の見回りの間に始まって終わると，親の番号ではexeまでたどれない（docs/DECISIONS.md の 2027-01-02）．
        起動の命令には，exeが開けて待つパイプの名前「番号.スレッド.乱数」がある．番号は，開けた側のもの（Chromiumの named_platform_channel_win.cc）．
        """
        found = name.lower() == WEBVIEW and re.search(r'--mojo-named-platform-channel-pipe=(\d+)\.', self._command(pid))
        return int(found[1]) if found else None

    def _fates(self):
        """最後に起動したものと子孫の，今の様子．終わったものも入れる．[[pid, 名前, 様子], …]"""
        found = []
        with self._lock:
            now = self._look()
            for pid, born in (self._runs[-1] if self._runs else {}).items():
                when, why = self._state(pid)
                why = why or ('番号を使い回した別のもの' if when != born else '動いている' if pid in now else '一覧にない')
                found.append([pid, self._names.get((pid, born), '？'), why])
        return found

    def whose(self, pid):
        """子孫でないと言うときの文に足す，その番号の正体と，追っているもの．"""
        found = self._fates()
        with self._lock:
            now = self._look()
            parent, name = now.get(pid, (None, None))
            born, holder = pid and self._born(pid), parent and self._born(parent)
            state = now.get(parent, (None, '一覧にない'))[1]
            if born and holder and holder > born:  # 本物の親は，子より先に作られている
                state = f'番号を使い回した別のもの（{state}）'
            run = self._runs[-1] if self._runs else {}
            return {
                '番号': pid, '親': parent, '親の様子': state, '名前': name, '作られた時刻': born,
                '命令': pid and self._command(pid), '追っているもの': [[*one, run.get(one[0])] for one in found],
            }

    def follow(self, pid):
        with self._lock:
            self._runs.append({pid: self._born(pid) or 0})

    def processes(self):
        """最後に起動したものと子孫のうち，まだ動いているもの．[{pid, parent, name, private, working}]．大きさはバイト．"""
        return self._alive(self._runs[-1:])

    def _alive(self, runs):
        with self._lock:
            now = self._look()
            alive = sorted(pid for run in runs for pid, born in run.items() if pid in now and self._born(pid) == born)
        found = []
        for pid in alive:
            private, working = self._usage(pid)
            found.append({'pid': pid, 'parent': now[pid][0], 'name': now[pid][1], 'private': private, 'working': working})
        return found

    def commands(self):
        """そのプロセスの起動の命令（引数の全部）．{pid: 文字}．読めないものは入れない．"""
        found = {one['pid']: self._command(one['pid']) for one in self.processes()}
        return {pid: text for pid, text in found.items() if text}

    def hosts(self):
        """そのプロセスのうち，頼んだexeの番号を，起動の命令から読めたWebView2．[[番号, 頼んだexeの番号], …]．"""
        return [[one['pid'], host] for one in self.processes() if (host := self._host(one['pid'], one['name']))]

    def kill(self):
        """最後に起動したものと子孫を，強制終了する．なくなるまで待つ．"""
        self._kill(self._runs[-1:])

    def stop(self, pid):
        """最後に起動したもののうち，1つだけを強制終了する．"""
        if pid not in {one['pid'] for one in self.processes()}:
            raise LookupError(f'{pid}は，起動したものではない')
        self._stop(pid)

    def _kill(self, runs):
        end = time.monotonic() + 10
        while (alive := self._alive(runs)) and time.monotonic() < end:
            for one in alive:
                self._stop(one['pid'])
            time.sleep(0.05)
        if alive:
            raise RuntimeError(f'止められない：{alive}')

    def end(self):
        self._kill(self._runs)


class Linux(Processes):
    def _snapshot(self):
        found = {}
        for place in Path('/proc').glob('[0-9]*'):
            try:
                text = (place / 'stat').read_text()
            except OSError:
                continue
            state, parent = text[text.rindex(')') + 2 :].split()[:2]
            if state != 'Z':
                found[int(place.name)] = (int(parent), text[text.index('(') + 1 : text.rindex(')')])
        return found

    def _state(self, pid):
        """(作られた時刻, '')．動いていなければ (None, その訳)．"""
        try:
            return int(Path(f'/proc/{pid}/stat').read_text().rpartition(')')[2].split()[19]), ''
        except OSError:
            return None, '番号がない'

    def _usage(self, pid):
        try:
            _, resident, shared = (int(v) * os.sysconf('SC_PAGE_SIZE') for v in Path(f'/proc/{pid}/statm').read_text().split()[:3])
        except OSError:
            return 0, 0
        return resident - shared, resident

    def _command(self, pid):
        try:
            return Path(f'/proc/{pid}/cmdline').read_text(errors='replace').replace('\0', ' ').strip()
        except OSError:
            return ''

    def _stop(self, pid):
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass

    def owner(self, port):
        """127.0.0.1のその番号で待っているプロセス．なければNone．"""
        rows = [line.split() for line in Path('/proc/net/tcp').read_text().splitlines()[1:]]
        doors = {f'socket:[{row[9]}]' for row in rows if row[3] == '0A' and row[1].endswith(f':{port:04X}')}
        for one in self.processes():
            for link in Path(f'/proc/{one["pid"]}/fd').glob('*'):
                try:
                    if os.readlink(link) in doors:
                        return one['pid']
                except OSError:
                    pass
        return None

    def windows(self, every=False):
        return []


if os.name == 'nt':
    from ctypes import wintypes as w

    kernel32, user32, gdi32, psapi, iphlpapi, ntdll = (
        ctypes.WinDLL(name, use_last_error=True) for name in ('kernel32', 'user32', 'gdi32', 'psapi', 'iphlpapi', 'ntdll')
    )
    EACH = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    SIZE = ctypes.c_size_t

    class Entry(ctypes.Structure):
        _fields_ = [
            ('size', w.DWORD), ('usage', w.DWORD), ('pid', w.DWORD), ('heap', SIZE), ('module', w.DWORD), ('threads', w.DWORD),
            ('parent', w.DWORD), ('priority', w.LONG), ('flags', w.DWORD), ('name', w.WCHAR * 260),
        ]

    class Memory(ctypes.Structure):
        _fields_ = [('size', w.DWORD), ('faults', w.DWORD)] + [
            (name, SIZE) for name in ('peak', 'working', 'a', 'b', 'c', 'd', 'pagefile', 'peak_pagefile', 'private')
        ]

    class Doing(ctypes.Structure):  # GUITHREADINFO
        _fields_ = [('size', w.DWORD), ('flags', w.DWORD)] + [(name, w.HWND) for name in ('active', 'focus', 'capture', 'menu', 'move', 'caret')] + [('rect', w.RECT)]

    class Key(ctypes.Structure):
        _fields_ = [('vk', w.WORD), ('scan', w.WORD), ('flags', w.DWORD), ('time', w.DWORD), ('extra', SIZE)]

    class Input(ctypes.Structure):  # INPUT．共用体は，一番大きいマウスの形（32バイト）に合わせる
        _fields_ = [('type', w.DWORD), ('key', Key), ('rest', w.DWORD * 2)]

    class Bitmap(ctypes.Structure):  # BITMAPINFOHEADER
        _fields_ = [
            ('size', w.DWORD), ('width', w.LONG), ('height', w.LONG), ('planes', w.WORD), ('bits', w.WORD),
            ('compression', w.DWORD), ('image', w.DWORD), ('x', w.LONG), ('y', w.LONG), ('used', w.DWORD), ('important', w.DWORD),
        ]

    class Placement(ctypes.Structure):  # WINDOWPLACEMENT
        _fields_ = [('length', w.UINT), ('flags', w.UINT), ('show', w.UINT), ('min', w.POINT), ('max', w.POINT), ('usual', w.RECT)]

    class IconInfo(ctypes.Structure):  # ICONINFO
        _fields_ = [('icon', w.BOOL), ('x', w.DWORD), ('y', w.DWORD), ('mask', w.HANDLE), ('color', w.HANDLE)]

    def declare(library, name, result, *arguments):
        function = getattr(library, name)
        function.restype, function.argtypes = result, arguments

    P = ctypes.c_void_p
    for line in (
        (kernel32, 'CreateToolhelp32Snapshot', w.HANDLE, w.DWORD, w.DWORD),
        (kernel32, 'Process32FirstW', w.BOOL, w.HANDLE, P),
        (kernel32, 'Process32NextW', w.BOOL, w.HANDLE, P),
        (kernel32, 'OpenProcess', w.HANDLE, w.DWORD, w.BOOL, w.DWORD),
        (kernel32, 'GetProcessTimes', w.BOOL, w.HANDLE, P, P, P, P),
        (kernel32, 'GetExitCodeProcess', w.BOOL, w.HANDLE, P),
        (kernel32, 'TerminateProcess', w.BOOL, w.HANDLE, w.UINT),
        (kernel32, 'CloseHandle', w.BOOL, w.HANDLE),
        (kernel32, 'OpenThread', w.HANDLE, w.DWORD, w.BOOL, w.DWORD),
        (kernel32, 'SuspendThread', w.DWORD, w.HANDLE),
        (kernel32, 'ResumeThread', w.DWORD, w.HANDLE),
        (kernel32, 'CreateFileW', w.HANDLE, w.LPCWSTR, w.DWORD, w.DWORD, P, w.DWORD, w.DWORD, w.HANDLE),
        (psapi, 'GetProcessMemoryInfo', w.BOOL, w.HANDLE, P, w.DWORD),
        (ntdll, 'NtQueryInformationProcess', w.LONG, w.HANDLE, w.ULONG, P, w.ULONG, P),
        (iphlpapi, 'GetExtendedTcpTable', w.DWORD, P, P, w.BOOL, w.ULONG, ctypes.c_int, w.ULONG),
        (user32, 'EnumWindows', w.BOOL, EACH, w.LPARAM),
        (user32, 'EnumChildWindows', w.BOOL, w.HWND, EACH, w.LPARAM),
        (user32, 'SendMessageTimeoutW', w.LPARAM, w.HWND, w.UINT, w.WPARAM, P, w.UINT, w.UINT, P),
        (user32, 'GetWindowTextW', ctypes.c_int, w.HWND, w.LPWSTR, ctypes.c_int),
        (user32, 'IsHungAppWindow', w.BOOL, w.HWND),
        (user32, 'GetClassNameW', ctypes.c_int, w.HWND, w.LPWSTR, ctypes.c_int),
        (user32, 'GetWindowThreadProcessId', w.DWORD, w.HWND, P),
        (user32, 'IsWindowVisible', w.BOOL, w.HWND),
        (user32, 'IsIconic', w.BOOL, w.HWND),
        (user32, 'IsZoomed', w.BOOL, w.HWND),
        (user32, 'IsWindowEnabled', w.BOOL, w.HWND),
        (user32, 'GetWindow', w.HWND, w.HWND, w.UINT),
        (user32, 'GetDlgCtrlID', ctypes.c_int, w.HWND),
        (user32, 'GetWindowRect', w.BOOL, w.HWND, P),
        (user32, 'GetWindowPlacement', w.BOOL, w.HWND, P),
        (user32, 'GetClientRect', w.BOOL, w.HWND, P),
        (user32, 'ClientToScreen', w.BOOL, w.HWND, P),
        (user32, 'WindowFromPoint', w.HWND, w.POINT),
        (user32, 'GetSystemMetrics', ctypes.c_int, ctypes.c_int),
        (user32, 'CreateWindowExW', w.HWND, w.DWORD, w.LPCWSTR, w.LPCWSTR, w.DWORD, *[ctypes.c_int] * 4, w.HWND, w.HMENU, w.HINSTANCE, P),
        (user32, 'DestroyWindow', w.BOOL, w.HWND),
        (user32, 'SetWindowPos', w.BOOL, w.HWND, w.HWND, *[ctypes.c_int] * 4, w.UINT),
        (user32, 'GetMessageW', w.BOOL, P, w.HWND, w.UINT, w.UINT),
        (user32, 'DispatchMessageW', w.LPARAM, P),
        (user32, 'PostThreadMessageW', w.BOOL, w.DWORD, w.UINT, w.WPARAM, w.LPARAM),
        (user32, 'GetAncestor', w.HWND, w.HWND, w.UINT),
        (user32, 'GetForegroundWindow', w.HWND),
        (user32, 'GetGUIThreadInfo', w.BOOL, w.DWORD, P),
        (user32, 'GetSystemMenu', w.HMENU, w.HWND, w.BOOL),
        (user32, 'GetMenuState', w.UINT, w.HMENU, w.UINT, w.UINT),
        (user32, 'SetForegroundWindow', w.BOOL, w.HWND),
        (user32, 'ShowWindowAsync', w.BOOL, w.HWND, ctypes.c_int),
        (user32, 'PostMessageW', w.BOOL, w.HWND, w.UINT, w.WPARAM, w.LPARAM),
        (user32, 'SendInput', w.UINT, w.UINT, P, ctypes.c_int),
        (user32, 'MapVirtualKeyW', w.UINT, w.UINT, w.UINT),
        (user32, 'SetCursorPos', w.BOOL, ctypes.c_int, ctypes.c_int),
        (user32, 'mouse_event', None, w.DWORD, w.DWORD, w.DWORD, w.DWORD, SIZE),
        (user32, 'PrivateExtractIconsW', w.UINT, w.LPCWSTR, *[ctypes.c_int] * 3, P, P, w.UINT, w.UINT),
        (user32, 'DestroyIcon', w.BOOL, w.HANDLE),
        (user32, 'GetIconInfo', w.BOOL, w.HANDLE, P),
        (user32, 'DrawIconEx', w.BOOL, w.HDC, ctypes.c_int, ctypes.c_int, w.HANDLE, ctypes.c_int, ctypes.c_int, w.UINT, w.HANDLE, w.UINT),
        (user32, 'GetDesktopWindow', w.HWND),
        (gdi32, 'PatBlt', w.BOOL, w.HDC, *[ctypes.c_int] * 4, w.DWORD),
        (user32, 'PrintWindow', w.BOOL, w.HWND, w.HDC, w.UINT),
        (user32, 'GetDC', w.HDC, w.HWND),
        (user32, 'ReleaseDC', ctypes.c_int, w.HWND, w.HDC),
        (gdi32, 'CreateCompatibleDC', w.HDC, w.HDC),
        (gdi32, 'CreateCompatibleBitmap', w.HANDLE, w.HDC, ctypes.c_int, ctypes.c_int),
        (gdi32, 'SelectObject', w.HANDLE, w.HDC, w.HANDLE),
        (gdi32, 'BitBlt', w.BOOL, w.HDC, *[ctypes.c_int] * 4, w.HDC, ctypes.c_int, ctypes.c_int, w.DWORD),
        (gdi32, 'GetDIBits', ctypes.c_int, w.HDC, w.HANDLE, w.UINT, w.UINT, P, P, w.UINT),
        (gdi32, 'DeleteObject', w.BOOL, w.HANDLE),
        (gdi32, 'DeleteDC', w.BOOL, w.HDC),
    ):
        declare(*line)

    KEYS = {
        'Enter': 0x0D, 'Esc': 0x1B, 'Tab': 0x09, 'Space': 0x20, 'Backspace': 0x08, 'Delete': 0x2E, 'Home': 0x24, 'End': 0x23,
        'Left': 0x25, 'Up': 0x26, 'Right': 0x27, 'Down': 0x28, 'PageUp': 0x21, 'PageDown': 0x22, 'Shift': 0x10, 'Ctrl': 0x11, 'Alt': 0x12, ',': 0xBC,
        **{f'F{n}': 0x6F + n for n in range(1, 13)},
    }

    class Windows(Processes):
        def __init__(self):
            user32.SetProcessDPIAware()  # 場所と大きさを，画面の画素のままで読む
            super().__init__()
            self._cover = None  # 隠すための窓を持つスレッド
            # カーソルを，窓の重ならないタスクバーの上に置く．窓の上にあると，ほかの場面の窓が重なっただけで「窓から出た」が画面に届き，出したヒントが消える
            user32.SetCursorPos(user32.GetSystemMetrics(0) * 3 // 4, user32.GetSystemMetrics(1) - 1)

        # ---- プロセス ----

        def _with(self, pid, access, work):
            handle = kernel32.OpenProcess(access, False, pid)
            if not handle:
                return None
            try:
                return work(handle)
            finally:
                kernel32.CloseHandle(handle)

        def _snapshot(self):
            found, one = {}, Entry(size=ctypes.sizeof(Entry))
            handle = kernel32.CreateToolhelp32Snapshot(2, 0)  # TH32CS_SNAPPROCESS
            if handle in (None, ctypes.c_void_p(-1).value):  # 読めなかったことを，1つもないことにしない
                raise ctypes.WinError(ctypes.get_last_error())
            more = kernel32.Process32FirstW(handle, ctypes.byref(one))
            error = ctypes.get_last_error()
            while more:
                found[one.pid] = (one.parent, one.name)
                more = kernel32.Process32NextW(handle, ctypes.byref(one))
            kernel32.CloseHandle(handle)
            if not found:
                raise ctypes.WinError(error)
            return found

        def _state(self, pid):
            """(作られた時刻, '')．動いていなければ (None, その訳)．誰かが握っている間は，終わっても番号が残る．"""

            def work(handle):
                code, made, others = w.DWORD(), ctypes.c_uint64(), [ctypes.c_uint64() for _ in range(3)]
                if not (kernel32.GetExitCodeProcess(handle, ctypes.byref(code)) and kernel32.GetProcessTimes(handle, ctypes.byref(made), *map(ctypes.byref, others))):
                    return None, f'調べられない（エラー {ctypes.get_last_error()}）'
                return (made.value, '') if code.value == 259 else (None, f'終わった（終了コード {code.value}）')  # 259は STILL_ACTIVE

            found = self._with(pid, 0x1000, work)
            if found:
                return found
            error = ctypes.get_last_error()
            return None, '番号がない' if error == 87 else f'開けない（エラー {error}）'  # ERROR_INVALID_PARAMETER

        def _usage(self, pid):
            memory = Memory(size=ctypes.sizeof(Memory))
            self._with(pid, 0x1010, lambda handle: psapi.GetProcessMemoryInfo(handle, ctypes.byref(memory), memory.size))
            return memory.private, memory.working

        def _command(self, pid):
            """ProcessCommandLineInformation．UNICODE_STRINGのすぐ後ろに，文字が続く形で返る．"""

            class Text(ctypes.Structure):
                _fields_ = [('length', w.USHORT), ('room', w.USHORT), ('at', P)]

            data = ctypes.create_string_buffer(66000)
            if self._with(pid, 0x1000, lambda handle: ntdll.NtQueryInformationProcess(handle, 60, data, len(data), None)) != 0:
                return ''
            text = Text.from_buffer(data)
            return ctypes.wstring_at(text.at, text.length // 2)

        def _stop(self, pid):
            self._with(pid, 0x0001, lambda handle: kernel32.TerminateProcess(handle, 1))

        def owner(self, port):
            """127.0.0.1のその番号で待っているプロセス．なければNone．"""
            size = w.DWORD(0)
            iphlpapi.GetExtendedTcpTable(None, ctypes.byref(size), False, 2, 3, 0)  # AF_INET，TCP_TABLE_OWNER_PID_LISTENER
            table = (w.DWORD * (size.value // 4 + 60))()
            size.value = ctypes.sizeof(table)
            if iphlpapi.GetExtendedTcpTable(table, ctypes.byref(size), False, 2, 3, 0):
                return None
            for i in range(table[0]):
                _, _, local, _, _, pid = table[1 + 6 * i : 7 + 6 * i]
                if ((local & 0xFF) << 8 | local >> 8 & 0xFF) == port:
                    return pid
            return None

        # ---- 窓を調べる ----

        def _ask(self, hwnd, message, number=0, data=None, wait=ANSWER):
            """窓に送り，返事を待つ．返すのは，返事までのms．waitミリ秒たっても返事がないか，窓がなければ None．"""
            began = time.perf_counter()
            if not user32.SendMessageTimeoutW(hwnd, message, number, data, 2, wait, ctypes.byref(SIZE())):  # 2は，固まったとみなされた窓では待たない
                return None
            return round((time.perf_counter() - began) * 1000, 1)

        def text(self, hwnd, wait=ANSWER):
            """部品の文字．相手の返事がないと読めない．読めなければ None．空の '' とは区別する．"""
            text = ctypes.create_unicode_buffer(1024)
            return None if self._ask(hwnd, 0x000D, 1024, text, wait) is None else text.value  # WM_GETTEXT

        def _window(self, hwnd):
            """窓の様子．相手の返事が要らない読み方だけを使う．忙しい窓を，ないことや題がないことにしないため．

            GetWindowTextWは，ほかのプロセスの窓では，Windowsが持っている題を返し，相手に聞かない．部品の文字は，これでは読めない．
            """
            title, name, pid, place = ctypes.create_unicode_buffer(1024), ctypes.create_unicode_buffer(256), w.DWORD(), w.RECT()
            user32.GetWindowTextW(hwnd, title, 1024)
            user32.GetClassNameW(hwnd, name, 256)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            user32.GetWindowRect(hwnd, ctypes.byref(place))
            return {
                'hwnd': hwnd, 'title': title.value, 'class': name.value, 'pid': pid.value, 'hung': bool(user32.IsHungAppWindow(hwnd)),
                'visible': bool(user32.IsWindowVisible(hwnd)), 'minimized': bool(user32.IsIconic(hwnd)), 'maximized': bool(user32.IsZoomed(hwnd)),
                'rect': [place.left, place.top, place.right - place.left, place.bottom - place.top],
                'enabled': bool(user32.IsWindowEnabled(hwnd)), 'owner': user32.GetWindow(hwnd, 4), 'id': user32.GetDlgCtrlID(hwnd),
            }

        def _list(self, start, *first):
            found = []
            back = EACH(lambda hwnd, _: found.append(hwnd) or True)
            if not start(*first, back, 0) and not first:  # EnumWindowsだけ．EnumChildWindowsの戻り値は，使わない決まり
                raise ctypes.WinError(ctypes.get_last_error())
            return found

        def admin(self):
            """管理者で動いているか．台が起動したexeも，同じになる．"""
            return bool(ctypes.WinDLL('shell32').IsUserAnAdmin())

        def windows(self, every=False):
            """見えている一番上の段の窓．前にあるものから．exeのものだけ．everyなら，ほかのソフトのものも．

            [{hwnd, title, class, pid, hung, visible, minimized, maximized, rect:[左,上,幅,高さ], enabled, owner, id}]
            enabledは，操作を受けるか（上に知らせや保存の窓が出ている間は偽）．ownerは，その窓を出した窓．idは，部品の番号（部品だけ）．
            hungは，Windowsが「応答なし」とみなしているか（5秒たってから真になる）．
            """
            mine = {one['pid'] for one in self.processes()}
            found = [self._window(hwnd) for hwnd in self._list(user32.EnumWindows) if user32.IsWindowVisible(hwnd)]
            return [one for one in found if every or one['pid'] in mine]

        def children(self, hwnd, wait=500):
            """窓の中の部品．知らせの窓の文や，保存の窓のボタンを読むため．waitミリ秒で文字を読めなかったものは，titleが None．"""
            found, silent = [], set()  # silentは，返事をしなかったスレッド．その部品を，1つずつ待たない
            for one in self._list(user32.EnumChildWindows, hwnd):
                text = None if user32.GetWindowThreadProcessId(one, None) in silent else self.text(one, wait)
                if text is None:
                    silent.add(user32.GetWindowThreadProcessId(one, None))  # 待つ間に部品がなくなったときは0で，ほかの部品は待つ
                found.append({**self._window(one), 'title': text})
            return found

        def answer(self, hwnd=None, wait=500):
            """窓が返事をするまでのms．waitミリ秒でしなければ None．何も起こさない合図（WM_NULL）で見る．"""
            return self._ask(hwnd or self._main(), 0, wait=wait)

        def doing(self, hwnd=None):
            """窓のスレッドが，×を受け取れる様子か．相手の返事は待たない．

            enabledは，操作を受けるか．closableは，×が使えるか（灰色でないか）．flagsは，2が移動か大きさの変更中，4と8と16がメニュー中．ほかは，その役の窓の種類で，なければ ''．
            """
            hwnd = hwnd or self._main()
            now = Doing(ctypes.sizeof(Doing))
            state = user32.GetMenuState(user32.GetSystemMenu(hwnd, False), 0xF060, 0)  # SC_CLOSE．項目がなければ全部のビットが1
            ok = user32.GetGUIThreadInfo(user32.GetWindowThreadProcessId(hwnd, None), ctypes.byref(now))
            return {
                'enabled': bool(user32.IsWindowEnabled(hwnd)), 'closable': not state & 3, 'read': bool(ok), 'flags': now.flags,
                **{name: self._window(one)['class'] if (one := getattr(now, name)) else '' for name in ('active', 'focus', 'capture', 'menu', 'move')},
                'front': user32.GetForegroundWindow() == hwnd,
            }

        def front(self):
            """一番前の窓．なければNone．"""
            hwnd = user32.GetForegroundWindow()
            return self._window(hwnd) if hwnd else None

        def cover(self, hwnd=None):
            """画面の全部を覆うふつうの窓を，その窓のすぐ上に1つ出す．入力は取らない．uncover() まで残る．

            一番上には出さない．同時に動いている，ほかの試験の窓を隠さないため．
            """
            target, ready = hwnd or self._main(), threading.Event()

            def show():
                left, top, width, height = (user32.GetSystemMetrics(n) for n in (76, 77, 78, 79))  # 全部の画面を合わせた場所
                # 見える枠なしの窓．0x100（SS_NOTIFY）がないと，この部品の上の点は，下の窓のものとみなされる
                hwnd = user32.CreateWindowExW(0, 'Static', '隠す窓', 0x80000100, left - 20, top - 20, width + 40, height + 40, None, None, None, None)
                above = user32.GetWindow(target, 3)
                while above and not user32.IsWindowVisible(above):
                    above = user32.GetWindow(above, 3)  # 1つ上の窓．なければ None で，cover は一番上になる
                user32.SetWindowPos(hwnd, above, 0, 0, 0, 0, 0x53)  # 出す．大きさ，場所，入力先は変えない
                ready.set()
                message = w.MSG()
                while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
                    user32.DispatchMessageW(ctypes.byref(message))
                user32.DestroyWindow(hwnd)

            self._cover = threading.Thread(target=show, daemon=True)
            self._cover.start()
            ready.wait(5)

        def uncover(self, hwnd=None):
            """隠す窓を消し，その窓を，ほかの窓の前に出す．入力先は変えない．"""
            if self._cover:
                user32.PostThreadMessageW(self._cover.native_id, 0x0012, 0, 0)  # WM_QUIT
                self._cover.join(5)
                self._cover = None
            for place in (-1, -2):  # 一度いつも前にしてから戻す．前にない側から，ほかの窓より前に出すため
                user32.SetWindowPos(hwnd or self._main(), place, 0, 0, 0, 0, 0x13)

        def exposure(self, hwnd=None):
            """窓がどれだけ見えているか．{minimized, seen: 見えている点の割合，front: 一番前の窓の題}．10×10の点で見る．"""
            hwnd = hwnd or self._main()
            one, front = self._window(hwnd), self.front()
            (left, top, width, height), seen = one['rect'], 0
            for i in range(100):
                at = w.POINT(left + width * (2 * (i % 10) + 1) // 20, top + height * (2 * (i // 10) + 1) // 20)
                seen += user32.GetAncestor(user32.WindowFromPoint(at), 2) == hwnd
            return {'minimized': one['minimized'], 'seen': 0 if one['minimized'] else seen / 100, 'front': front and front['title']}

        def _main(self):
            for one in self.windows():
                if one['title'] == TITLE and one['class'] != '#32770':  # #32770は，知らせの窓と，保存と開く窓
                    return one['hwnd']
            raise LookupError(f'{TITLE}の窓がない\n{self._report()}')

        def _report(self):
            """窓が見つからないときの文に足す．起動したものの見える窓と，題が同じ窓，「応答なし」の代わりの窓（Ghost）と，プロセス．"""
            mine, found, hidden = {one['pid'] for one in self.processes()}, [], 0
            for one in map(self._window, self._list(user32.EnumWindows)):
                ours = one['pid'] in mine
                if ours and one['visible'] or one['title'].startswith(TITLE) or one['class'] == 'Ghost':
                    answer = self.answer(one['hwnd'])
                    found.append([
                        one['title'], one['class'], f'pid {one["pid"]}' + ('' if ours else '（起動したものではない）'), one['rect'],
                        '見える' if one['visible'] else '見えない', '返事なし' if answer is None else f'返事 {answer} ms', *(['応答なし'] if one['hung'] else []),
                    ])
                else:
                    hidden += ours
            missed = f'\nプロセスの一覧を読めなかった {len(self._missed)}回：{self._missed[-1]}' if self._missed else ''
            return f'今ある窓：{found}　起動したものの，ほかの見えない窓 {hidden}\n追っているプロセス：{self._fates()}{missed}'

        # ---- 窓を動かす．hwndを省くと，ツールの窓 ----

        def minimize(self, hwnd=None):
            user32.ShowWindowAsync(hwnd or self._main(), 6)

        def restore(self, hwnd=None):
            user32.ShowWindowAsync(hwnd or self._main(), 9)

        def maximize(self, hwnd=None):
            user32.ShowWindowAsync(hwnd or self._main(), 3)

        def placement(self, hwnd=None):
            """GetWindowPlacementの答え．{ok, flags, show, usual:[左,上,右,下]}．app/main.py の window_box が見るものと同じ．usualは，タスクバーを除いた場所から数えた値．flagsの2は，元に戻すと最大化．"""
            place = Placement(ctypes.sizeof(Placement))
            ok = user32.GetWindowPlacement(hwnd or self._main(), ctypes.byref(place))
            box = place.usual
            return {'ok': bool(ok), 'flags': place.flags, 'show': place.show, 'usual': [box.left, box.top, box.right, box.bottom]}

        def close(self, hwnd=None):
            """右上の×と同じ．返すのは，その前に見た answer()．返事をしない窓にも，×はあとで届く．"""
            hwnd = hwnd or self._main()
            answer = self.answer(hwnd)
            self._post(hwnd, 0x0112, 0xF060)  # WM_SYSCOMMAND，SC_CLOSE
            return answer

        def end_task(self, hwnd=None):
            """タスクの終了，taskkill（/Fなし）と同じ．×と違い，保存の窓が出ている間も届く．"""
            self._post(hwnd or self._main(), 0x0010)  # WM_CLOSE

        def activate(self, hwnd=None):
            """一番前に出す．出たら真．

            Windowsは，直前に入力を送った側にだけ，窓を前に出すことを許す．何も動かさないマウスの入力を1つ送ってから頼む．
            今前にある側の入力につなぐ方法（AttachThreadInput）では，ActionsのPCで，前に出ないことがあった．
            """
            hwnd = hwnd or self._main()
            nothing = Input()  # 0は，マウスの入力．場所もボタンも変えない
            if user32.SendInput(1, ctypes.byref(nothing), ctypes.sizeof(Input)) != 1:
                raise ctypes.WinError(ctypes.get_last_error())
            user32.SetForegroundWindow(hwnd)
            return user32.GetForegroundWindow() == hwnd

        def freeze(self, hwnd=None):
            """窓のスレッドを止める．忙しくて返事をしない窓の代わり．thaw() で動かす．"""
            self._frozen = kernel32.OpenThread(0x0002, False, user32.GetWindowThreadProcessId(hwnd or self._main(), None))  # THREAD_SUSPEND_RESUME
            if not self._frozen or kernel32.SuspendThread(self._frozen) == 0xFFFFFFFF:
                raise ctypes.WinError(ctypes.get_last_error())

        def thaw(self):
            kernel32.ResumeThread(self._frozen)
            kernel32.CloseHandle(self._frozen)

        # ---- 保存と開く窓．使うのは _dialog.js ----

        def _post(self, hwnd, message, number=0):
            if not user32.PostMessageW(hwnd, message, number, 0):
                raise ctypes.WinError(ctypes.get_last_error())

        def fill(self, hwnd, text):
            """入力欄を，打ったのと同じに書き替える．返すのは，そのあとの文字．"""
            for message, number, data in ((0x00B1, 0, -1), (0x00C2, 1, ctypes.create_unicode_buffer(text))):  # EM_SETSEL（全部を選ぶ），EM_REPLACESEL
                if self._ask(hwnd, message, number, data) is None:
                    raise TimeoutError(f'入力欄が，{ANSWER / 1000:g}秒たっても返事をしない')
            return self.text(hwnd)

        def push(self, hwnd):
            """ボタンを押す．"""
            self._post(hwnd, 0x00F5)  # BM_CLICK

        def command(self, hwnd, number):
            """窓に，その番号のボタンが押されたと伝える．"""
            self._post(hwnd, 0x0111, number)  # WM_COMMAND

        def task_button(self, hwnd, number):
            """TaskDialogの形の窓の，その番号のボタンを押す．ほかの形の窓では，何も起きない．"""
            self._post(hwnd, 0x0466, number)  # TDM_CLICK_BUTTON

        # ---- ファイル ----

        def hold(self, path):
            """ファイルを，ほかから読めない形で開いておく．"""
            self._held = kernel32.CreateFileW(path, 0x80000000, 0, None, 3, 0, None)  # GENERIC_READ，共有なし，OPEN_EXISTING
            if self._held in (None, ctypes.c_void_p(-1).value):
                raise ctypes.WinError(ctypes.get_last_error())

        def release(self):
            if not kernel32.CloseHandle(self._held):
                raise ctypes.WinError(ctypes.get_last_error())

        # ---- キーとマウス．キーは，一番前の窓に届く ----

        def _send(self, keys):
            events = (Input * len(keys))(*(Input(1, Key(vk, scan, flags, 0, 0)) for vk, scan, flags in keys))
            if user32.SendInput(len(events), events, ctypes.sizeof(Input)) != len(events):
                raise ctypes.WinError(ctypes.get_last_error())

        def press(self, name):
            """'Enter'，'Alt+S'，'Ctrl+L' など．本物のキーボードと同じに，キーの場所の番号も付ける．ないと，画面の側で e.code が空になる．"""
            codes = [KEYS.get(part) or ord(part.upper()) for part in name.split('+')]
            keys = [(code, user32.MapVirtualKeyW(code, 0), int(0x21 <= code <= 0x2E)) for code in codes]  # 1は，矢印やHomeなど，テンキーと番号が同じもの（KEYEVENTF_EXTENDEDKEY）
            self._send(keys + [(code, place, flags | 2) for code, place, flags in reversed(keys)])

        def write(self, text):
            """文字を打つ．日本語も入る．"""
            data = text.encode('utf-16-le')
            units = struct.unpack(f'<{len(data) // 2}H', data)
            self._send([(0, unit, flags) for unit in units for flags in (4, 6)])  # KEYEVENTF_UNICODE，離すとき

        def move(self, x, y, hwnd=None):
            """カーソルを，窓の内側の1点へ移す．"""
            at = w.POINT(x, y)
            user32.ClientToScreen(hwnd or self._main(), ctypes.byref(at))
            user32.SetCursorPos(at.x, at.y)
            user32.mouse_event(1, 0, 0, 0, 0)  # 場所を移しただけでは，窓に知らせが届かないことがある

        def click(self, x, y, hwnd=None, right=False):
            """窓の内側の1点を，本物のマウスで押す．"""
            self.move(x, y, hwnd)
            for flags in (8, 16) if right else (2, 4):  # 押す，離す
                user32.mouse_event(flags, 0, 0, 0, 0)

        # ---- 本物の画面の画素 ----

        def _grab(self, hwnd, screen):
            """窓の内側の画素．(幅, 高さ, BGRAの並び)．screenなら，今の画面に出ているもの（ほかの窓が重なっていれば，それ）．"""
            place, at = w.RECT(), w.POINT()
            user32.GetClientRect(hwnd, ctypes.byref(place))
            user32.ClientToScreen(hwnd, ctypes.byref(at))
            width, height = place.right, place.bottom
            if width <= 0 or height <= 0:
                return 0, 0, b''
            source = user32.GetDC(None)
            memory, bitmap = gdi32.CreateCompatibleDC(source), gdi32.CreateCompatibleBitmap(source, width, height)
            before = gdi32.SelectObject(memory, bitmap)
            if screen:
                gdi32.BitBlt(memory, 0, 0, width, height, source, at.x, at.y, 0x00CC0020)  # SRCCOPY
            else:
                user32.PrintWindow(hwnd, memory, 3)  # PW_CLIENTONLY，PW_RENDERFULLCONTENT
            gdi32.SelectObject(memory, before)
            data, shape = ctypes.create_string_buffer(width * height * 4), Bitmap(ctypes.sizeof(Bitmap), width, -height, 1, 32)
            gdi32.GetDIBits(source, bitmap, 0, height, data, ctypes.byref(shape), 0)
            gdi32.DeleteObject(bitmap)
            gdi32.DeleteDC(memory)
            user32.ReleaseDC(None, source)
            return width, height, data.raw

        def pixel(self, x, y, hwnd=None):
            """窓の内側の1点の色．{window:[赤,緑,青], screen:同じ}．

            windowは窓が描いているもの．screenは画面に出ているもの．そこに，ほかの窓が重なっていればNone．
            """
            hwnd = hwnd or self._main()
            at, colors = w.POINT(x, y), {}
            user32.ClientToScreen(hwnd, ctypes.byref(at))
            top = user32.GetAncestor(user32.WindowFromPoint(at), 2) == hwnd  # GA_ROOT
            for name in ('window', 'screen'):
                width, height, data = self._grab(hwnd, name == 'screen')
                inside = x < width and y < height and (top or name == 'window')
                colors[name] = [data[(y * width + x) * 4 + i] for i in (2, 1, 0)] if inside else None
            return colors

        # ---- アイコン ----

        def _draw(self, icon, size):
            """絵を白い地に描いた画素．"""
            source = user32.GetDC(None)
            memory, bitmap = gdi32.CreateCompatibleDC(source), gdi32.CreateCompatibleBitmap(source, size, size)
            before = gdi32.SelectObject(memory, bitmap)
            gdi32.PatBlt(memory, 0, 0, size, size, 0x00FF0062)  # WHITENESS
            user32.DrawIconEx(memory, 0, 0, icon, size, size, 0, None, 3)  # DI_NORMAL
            gdi32.SelectObject(memory, before)
            data, shape = ctypes.create_string_buffer(size * size * 4), Bitmap(ctypes.sizeof(Bitmap), size, -size, 1, 32)
            gdi32.GetDIBits(source, bitmap, 0, size, data, ctypes.byref(shape), 0)
            gdi32.DeleteObject(bitmap)
            gdi32.DeleteDC(memory)
            user32.ReleaseDC(None, source)
            return data.raw

        def _file_icon(self, path, size):
            """ファイル（.icoか.exe）の1つ目の絵の画素．エクスプローラーと同じように，Windowsが取り出す．なければ None．"""
            icon = w.HANDLE()
            if user32.PrivateExtractIconsW(str(path), 0, size, size, ctypes.byref(icon), None, 1, 0) != 1 or not icon:
                return None
            try:
                return self._draw(icon, size)
            finally:
                user32.DestroyIcon(icon)

        def _gap(self, one, other):
            """2つの絵の画素の差の平均（0〜255）．どちらかがなければ None．"""
            if not one or not other:
                return None
            pairs = [abs(a - b) for n in range(3) for a, b in zip(one[n::4], other[n::4])]
            return round(sum(pairs) / len(pairs), 2)

        def file_icon(self, path, other, size):
            """2つのファイルの絵の差．"""
            return self._gap(self._file_icon(path, size), self._file_icon(other, size))

        def window_icon(self, big, other, hwnd=None):
            """窓に付いている絵と，ファイルの絵の差．{size, gap}．付いていなければ None．bigが真ならタスクバーなど，偽なら題の左の小さい方．"""
            icon = SIZE()
            if not user32.SendMessageTimeoutW(hwnd or self._main(), 0x7F, int(big), None, 2, ANSWER, ctypes.byref(icon)) or not icon.value:  # WM_GETICON
                return None
            info, shape = IconInfo(), Bitmap(ctypes.sizeof(Bitmap))
            if not user32.GetIconInfo(icon.value, ctypes.byref(info)):
                raise ctypes.WinError(ctypes.get_last_error())
            source = user32.GetDC(None)
            gdi32.GetDIBits(source, info.color, 0, 0, None, ctypes.byref(shape), 0)
            user32.ReleaseDC(None, source)
            for part in (info.mask, info.color):
                gdi32.DeleteObject(part)
            size = shape.width
            return {'size': size, 'gap': self._gap(self._draw(icon.value, size), self._file_icon(other, size))}

        def desktop(self):
            """画面の全部の窓．picture に渡すと，タスクバーも写る．"""
            return user32.GetDesktopWindow()

        def picture(self, path, screen=False, hwnd=None):
            """窓の内側をPNGにする．返すのは [幅, 高さ]．"""
            width, height, data = self._grab(hwnd or self._main(), screen)
            rows = bytearray()
            for y in range(height):
                line = data[y * width * 4 : (y + 1) * width * 4]
                color = bytearray(width * 3)
                color[0::3], color[1::3], color[2::3] = line[2::4], line[1::4], line[0::4]
                rows += b'\0' + color

            def part(kind, body):
                return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body))

            Path(path).parent.mkdir(parents=True, exist_ok=True)
            Path(path).write_bytes(
                b'\x89PNG\r\n\x1a\n' + part(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
                + part(b'IDAT', zlib.compress(bytes(rows))) + part(b'IEND', b'')
            )
            return [width, height]


def make():
    return Windows() if os.name == 'nt' else Linux()

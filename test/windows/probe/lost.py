"""一時的な調査．窓に送った WM_SYSCOMMAND（SC_CLOSE）が，窓に届く前に消えるかを数える．調べ終わったら消す．

    python lost.py 秒 [filter]
送る番号をlParamに入れ，(1) 列から取り出された所（WH_GETMESSAGE），(2) 窓の手続きに届いた所 を比べる．窓は閉じさせない．
"""
import ctypes, json, os, subprocess, sys, tempfile, threading, time, traceback
from collections import Counter
from ctypes import wintypes as w
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
import webview
from app import main as app

SECONDS, FILTER, KEEP, MOUSE = float(sys.argv[1]), 'filter' in sys.argv, 'keep' in sys.argv, 'mouse' in sys.argv
counts = Counter()
u, k, c = ctypes.WinDLL('user32', use_last_error=True), ctypes.WinDLL('kernel32', use_last_error=True), ctypes.WinDLL('comctl32')
P, SZ = ctypes.c_void_p, ctypes.c_size_t
HOOK = ctypes.WINFUNCTYPE(SZ, ctypes.c_int, SZ, P)
SUB = ctypes.WINFUNCTYPE(SZ, P, w.UINT, SZ, SZ, SZ, SZ)
u.SetWindowsHookExW.restype, u.SetWindowsHookExW.argtypes = P, (ctypes.c_int, HOOK, P, w.DWORD)
u.CallNextHookEx.restype, u.CallNextHookEx.argtypes = SZ, (P, ctypes.c_int, SZ, P)
u.PostMessageW.argtypes = (P, w.UINT, SZ, SZ)
def named(name, number):
    try:
        return getattr(c, name)
    except AttributeError:
        return c[number]


SetSub, DefSub = named('SetWindowSubclass', 410), named('DefSubclassProc', 413)
SetSub.argtypes, DefSub.argtypes, DefSub.restype = (P, SUB, SZ, SZ), (P, w.UINT, SZ, SZ), SZ
k.GetModuleHandleExW.argtypes = (w.DWORD, P, P)
k.GetModuleFileNameW.argtypes = (P, w.LPWSTR, w.DWORD)
k.RtlCaptureStackBackTrace.argtypes = (w.DWORD, w.DWORD, P, P)

posted, taken, came, stacks, keep = {}, {}, {}, {}, []
CLOSE, END, MINE = 0xF060, 0x10, 0x5A000000


def modules():
    got = (P * 62)()
    names = []
    for i in range(k.RtlCaptureStackBackTrace(0, 62, got, None)):
        h, name = P(), ctypes.create_unicode_buffer(260)
        one = '?'
        if got[i] and k.GetModuleHandleExW(6, P(got[i]), ctypes.byref(h)):
            k.GetModuleFileNameW(h, name, 260)
            one = os.path.basename(name.value)
        if not names or names[-1] != one:
            names.append(one)
    return ' < '.join(names)


def plant(hwnd):
    @HOOK
    def hook(code, how, at):
        m = ctypes.cast(at, ctypes.POINTER(w.MSG))[0]
        if code == 0 and how & 1 and m.message in (0xA1, 0xA3):
            counts['押した取り出し'] += 1
            counts[modules()] += 1
        n = (m.lParam or 0) & 0xFFFFFFFF
        if code == 0 and how & 1 and n & 0xFF000000 == MINE and m.message in (0x112, 0x10):
            taken[n] = m.message
            stacks[n] = modules() + ' ／ ' + ' < '.join(f'{os.path.basename(f.filename)}:{f.lineno} {f.name}' for f in reversed(traceback.extract_stack()[:-1]))
        return u.CallNextHookEx(None, code, how, at)

    @SUB
    def sub(h, m, wp, lp, *_):
        if m in (0xA1, 0xA3):
            counts['押した到達'] += 1
            return 0
        if m == 0x10 and KEEP:
            counts['WM_CLOSE到達'] += 1
            return 0
        if m in (0x112, 0x10) and lp & 0xFF000000 == MINE:
            came[lp] = m
            return 0
        return DefSub(h, m, wp, lp)
    keep.extend((hook, sub))
    print('hook', u.SetWindowsHookExW(3, hook, None, k.GetCurrentThreadId()), 'sub', SetSub(hwnd, sub, 1, 0), flush=True)


def message_filter():
    """COMの待ちの間，列の知らせを捨てさせない．IMessageFilter を自作する．"""
    o = ctypes.WinDLL('ole32')
    QI = ctypes.WINFUNCTYPE(ctypes.c_long, P, P, P)
    REF = ctypes.WINFUNCTYPE(w.ULONG, P)
    IN = ctypes.WINFUNCTYPE(w.DWORD, P, w.DWORD, P, w.DWORD, P)
    RE = ctypes.WINFUNCTYPE(w.DWORD, P, P, w.DWORD, w.DWORD)
    calls = Counter()

    def query(this, iid, out):
        ctypes.cast(out, ctypes.POINTER(P))[0] = this
        return 0

    def pending(*_):
        calls['pending'] += 1
        return 1  # PENDINGMSG_WAITNOPROCESS
    table = (P * 6)()
    fns = [QI(query), REF(lambda _: 1), REF(lambda _: 1), IN(lambda *_: 0), RE(lambda *_: 0xFFFFFFFF), RE(pending)]
    for i, f in enumerate(fns):
        table[i] = ctypes.cast(f, P).value
    this = (P * 1)(ctypes.addressof(table))
    keep.extend((table, fns, this, calls))
    old = P()
    print('CoRegisterMessageFilter', hex(o.CoRegisterMessageFilter(ctypes.byref(this), ctypes.byref(old)) & 0xFFFFFFFF), 'old', old.value, flush=True)
    return calls


class Api:
    def echo(self, v):
        return v


PAGE = """<input id=a><div id=b></div><script>
let n=0; window.addEventListener('pywebviewready',()=>{ for(let i=0;i<3;i++)(async()=>{for(;;){await pywebview.api.echo('x'.repeat(200)+n);document.getElementById('b').textContent=++n;await new Promise(r=>setTimeout(r,i*7));}})(); });
</script>"""


def work(window, calls):
    window.events.loaded.wait(60)
    time.sleep(2)
    begin, n = time.monotonic(), 0
    if MOUSE:
        box = w.RECT()
        u.SetWindowPos(P(hwnd[0]), P(-1), 0, 0, 0, 0, 3)
        u.GetWindowRect(P(hwnd[0]), ctypes.byref(box))
        u.SetCursorPos((box.left + box.right) // 2, box.top + 15)
        while time.monotonic() - begin < SECONDS:
            n += 1
            u.mouse_event(2, 0, 0, 0, 0)
            u.mouse_event(4, 0, 0, 0, 0)
            time.sleep(.005)
        time.sleep(3)
        print('RESULT mouse 送った', n, dict(counts), '画面の往復', window.evaluate_js('n'), flush=True)
        os._exit(0)
    if KEEP:
        while time.monotonic() - begin < SECONDS:
            n += 1
            u.PostMessageW(hwnd[0], 0x112, CLOSE, 0)
            time.sleep(.003)
        time.sleep(3)
        print('RESULT keep SC_CLOSEを送った', n, dict(counts), '画面の往復', window.evaluate_js('n'), flush=True)
        os._exit(0)
    while time.monotonic() - begin < SECONDS:
        n += 1
        code = 0x112 if n % 2 else 0x10
        posted[MINE + n] = code
        u.PostMessageW(hwnd[0], code, CLOSE if code == 0x112 else 0, MINE + n)
        time.sleep(.003)
    time.sleep(3)
    for code, name in ((0x112, 'SC_CLOSE'), (0x10, 'WM_CLOSE')):
        sent = [x for x in posted if posted[x] == code]
        lost = [x for x in sent if x not in came]
        gone = [x for x in lost if x not in taken]
        print(f'RESULT {name} filter={FILTER} 送った{len(sent)} 届かない{len(lost)} うち取り出しも見えない{len(gone)}', flush=True)
        for text, count in Counter(stacks[x] for x in lost if x in stacks).most_common(4):
            print(f'  LOST {count}回 {text}', flush=True)
        for text, count in Counter(stacks[x] for x in sent if x in came and x in stacks).most_common(3):
            print(f'  came {count}回 {text}', flush=True)
    print('filter calls', dict(calls or {}), '画面の往復', window.evaluate_js('n'), flush=True)
    os._exit(0)


hwnd, calls = [0], [None]
app.set_browser(webview)
window = webview.create_window('probe', html=PAGE, js_api=Api())


def shown():
    hwnd[0] = window.native.Handle.ToInt64()
    if FILTER:
        calls[0] = message_filter()
    plant(hwnd[0])
    if KEEP:
        keeper.start(hwnd[0])


keeper = app.CloseKeeper()
window.events.before_show += shown
threading.Timer(SECONDS + 90, lambda: (print('時間切れ', len(posted), len(came), flush=True), os._exit(3))).start()
webview.start(lambda win: work(win, calls[0]), (window,), gui='edgechromium', storage_path=tempfile.mkdtemp())

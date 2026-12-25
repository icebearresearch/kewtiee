"""Private stdin/stdout bridge. Read only visible Windows frame geometry."""
from ctypes import (WINFUNCTYPE, WinDLL, byref, c_longlong, c_void_p,
                    create_unicode_buffer, sizeof)
from ctypes.wintypes import BOOL, DWORD, HWND, LPARAM, RECT
import json
import sys

user = WinDLL("user32")
dwm = WinDLL("dwmapi")
user.SetThreadDpiAwarenessContext(c_void_p(-4))  # Per-monitor V2, physical pixels
user.GetWindowLongPtrW.restype = c_longlong
callback = WINFUNCTYPE(BOOL, HWND, LPARAM)
owner = int(sys.argv[1])
test_owner = int(sys.argv[2])
targets = {}
serial = 0


def geometry(handle, expected=None):
    window = HWND(handle)
    pid = DWORD()
    thread = user.GetWindowThreadProcessId(window, byref(pid))
    if not thread or pid.value == owner or (test_owner and pid.value != test_owner):
        return
    if expected and expected != (pid.value, thread):
        return
    if not user.IsWindowVisible(window) or user.IsIconic(window):
        return
    cloaked = DWORD()
    if not dwm.DwmGetWindowAttribute(window, 14, byref(cloaked), sizeof(cloaked)) and cloaked.value:
        return
    rect = RECT()
    if dwm.DwmGetWindowAttribute(window, 9, byref(rect), sizeof(rect)):
        if not user.GetWindowRect(window, byref(rect)):
            return
    if rect.right - rect.left < 80 or rect.bottom - rect.top < 40:
        return
    return [rect.left, rect.top, rect.right, rect.bottom], (pid.value, thread)


def scan():
    global targets, serial
    previous = {value: key for key, value in targets.items()}
    found = {}
    edges = []
    covers = []

    @callback
    def visit(handle, _):
        global serial
        result = geometry(handle)
        if not result:
            return True
        box, identity = result
        window = HWND(handle)
        # Skip tool windows, transparent overlays, menus and the desktop shell.
        if user.GetWindowLongPtrW(window, -20) & (0x80 | 0x20 | 0x08000000):
            return True
        name = create_unicode_buffer(128)
        user.GetClassNameW(window, name, len(name))
        if name.value in {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "#32768"}:
            return True
        left, top, right, bottom = box
        if not user.IsZoomed(window) and right - left >= 150 and bottom - top >= 80:
            # EnumWindows is in stacking order. Only offer exposed spans.
            spans = [(left, right)]
            for x1, y1, x2, y2 in covers:
                if y1 <= top + 2 < y2:
                    spans = [(a, b) for lo, hi in spans
                             for a, b in ((lo, min(hi, x1)), (max(lo, x2), hi)) if b-a >= 96]
            if spans:
                key = previous.get((handle, identity))
                if key is None:
                    serial += 1
                    key = serial
                found[key] = (handle, identity)
                edges.append([key, left, top, right, spans])
        covers.append(box)
        return True

    user.EnumWindows(visit, 0)
    # A scan for a second window must not invalidate the current attachment.
    targets.update(found)
    if len(targets) > 256:
        targets = {k: v for k, v in targets.items() if user.IsWindow(HWND(v[0]))}
    return edges


def follow(key):
    if key in targets:
        handle, identity = targets[key]
        result = geometry(handle, identity)
        if result and not user.IsZoomed(HWND(handle)):
            left, top, right, _ = result[0]
            return [[key, left, top, right, [[left, right]]]]
        targets.pop(key, None)
    return []


for line in sys.stdin:
    try:
        key = int(line)
        rows = follow(key) if key else scan()
    except (ValueError, OSError):
        rows = []
    print(json.dumps(rows, separators=(",", ":")), flush=True)

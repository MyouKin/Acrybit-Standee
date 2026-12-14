"""Query the X11 compositor selection without modifying the display."""

import ctypes as c

x = c.CDLL("libX11.so.6")
x.XOpenDisplay.restype = c.c_void_p
d = x.XOpenDisplay(None)
if d:
    display = c.c_void_p(d)
    screen = x.XDefaultScreen(display)
    atom = x.XInternAtom(display, f"_NET_WM_CM_S{screen}".encode(), 1)
    print(int(bool(atom and x.XGetSelectionOwner(display, atom))))
    x.XCloseDisplay(display)
else:
    print(0)

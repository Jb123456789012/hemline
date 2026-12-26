# How the window of the downloaded disk image looks. Read by dmgbuild, see build.sh.
import os

files = [os.environ["HEMLINE_APP"]]
symlinks = {"Applications": "/Applications"}
background = os.path.join(os.environ["HEMLINE_MAC"], "disk.png")  # disk@2x.png is found by its name
icon = os.path.join(os.environ["HEMLINE_APP"], "Contents/Resources/Hemline.icns")
format = "UDZO"
window_rect = ((200, 160), (640, 468))
icon_size = 112
text_size = 14
icon_locations = {"Hemline.app": (160, 170), "Applications": (480, 170)}

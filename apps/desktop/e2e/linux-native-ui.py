"""Drive native GTK controls that WebKitWebDriver cannot see."""

import os
from pathlib import Path
import subprocess
import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib


def children(node):
    for index in range(node.get_child_count()):
        child = node.get_child_at_index(index)
        if child is not None:
            yield child


def find(node, matches):
    if matches(node):
        return node
    if node.get_role() == Atspi.Role.DOCUMENT_WEB:
        return None
    for child in children(node):
        result = find(child, matches)
        if result is not None:
            return result
    return None


def wait_for(description, lookup):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        try:
            result = lookup()
            if result is not None:
                return result
        except GLib.Error:
            # Native menus and dialogs can appear while we read the tree.
            pass
        time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {description}")


def application(desktop, executable):
    for candidate in children(desktop):
        pid = candidate.get_process_id()
        try:
            if os.path.samefile(f"/proc/{pid}/exe", executable):
                return candidate
        except FileNotFoundError:
            continue
    return None


def showing_name(node, name):
    return node.get_name() == name and node.get_state_set().contains(Atspi.StateType.SHOWING)


def click_menu_item(node):
    bounds = node.get_component_iface().get_extents(Atspi.CoordType.SCREEN)
    if bounds.width <= 0 or bounds.height <= 0:
        raise RuntimeError(f"No screen bounds for native menu item {node.get_name()}")
    x = bounds.x + bounds.width // 2
    y = bounds.y + bounds.height // 2
    subprocess.run(["xdotool", "mousemove", str(x), str(y), "click", "1"], check=True)


def choose(editor, label):
    def locate_dialog():
        return find(editor, lambda node: node.get_role() == Atspi.Role.ALERT and (
            showing_name(node, "Unsaved Changes") or find(node, lambda child: (
                child.get_role() == Atspi.Role.LABEL and showing_name(child, "Unsaved Changes")
            )) is not None
        ))

    dialog = wait_for("the editor’s native Unsaved Changes dialog", locate_dialog)
    button = wait_for(f"{label} in the native dialog", lambda: find(
        dialog, lambda node: showing_name(node, label) and node.get_role() == Atspi.Role.PUSH_BUTTON
    ))
    actions = button.get_action_iface()
    if not actions.do_action(0):
        raise RuntimeError(f"Could not activate the native {label} button")
    if label == "Cancel":
        wait_for("the native dialog to close", lambda: True if locate_dialog() is None else None)


def main():
    desktop = Atspi.get_desktop(0)
    command = sys.argv[1]
    executable = Path(sys.argv[2]).resolve(strict=True)
    editor = wait_for("the installed editor in the accessibility tree", lambda: application(desktop, executable))
    if command == "pid":
        print(editor.get_process_id())
    elif command == "choose":
        choose(editor, sys.argv[3])
    elif command == "quit":
        menu_bar = wait_for("the native menu bar", lambda: find(editor, lambda node: node.get_role() == Atspi.Role.MENU_BAR))
        file_menu = wait_for("the native File menu", lambda: find(menu_bar, lambda node: showing_name(node, "File")))
        click_menu_item(file_menu)
        quit_item = wait_for("File → Quit", lambda: find(file_menu, lambda node: showing_name(node, "Quit")))
        click_menu_item(quit_item)
    else:
        raise ValueError(f"Unknown native UI command {command}")


if __name__ == "__main__":
    main()

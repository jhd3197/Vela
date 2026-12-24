"""Import the bundled example into a closed Vela Portable workspace."""
import sys
from pathlib import Path
import tkinter as tk
from tkinter import filedialog, messagebox
from cryptography.hazmat.primitives.serialization import load_pem_public_key

from vela_image import inspect_image, install, read


def run():
    app = tk.Tk()
    app.title("Vela Images")
    app.configure(bg="#131923", padx=32, pady=32)
    app.resizable(False, False)
    folder = Path(getattr(sys, "_MEIPASS", Path(__file__).parent)) / "education"
    doc = inspect_image(folder / "Education.velaimage", load_pem_public_key(read(folder / "public.pem", 8192)))

    def label(text, size=11, color="#b8c5dc", bold=False):
        tk.Label(app, text=text, bg="#131923", fg=color, anchor="w", justify="left",
                 font=("Segoe UI", size, "bold" if bold else "normal"),
                 wraplength=430).pack(fill="x", pady=4)

    label("Vela Images", 12, "#bba4ff", True)
    label(doc["name"], 22, "#ffffff", True)
    label("Signed starter  ·  " + doc["license"] + "  ·  No app permissions")
    label("\n".join("   •   " + name for name in doc["files"]), 11, "#ffffff")
    label("Close Vela Portable first. Choose a name, then select its Workspace folder. Your new device will be asleep.")
    label("Device name", 10, "#ffffff", True)
    name = tk.Entry(app, bg="#1d2636", fg="white", insertbackground="white",
                    font=("Segoe UI", 13), relief="flat", width=36)
    name.insert(0, doc["name"])
    name.pack(fill="x", ipady=8)
    name.focus_set()

    def submit():
        selection = filedialog.askdirectory(parent=app, mustexist=True, title="Choose the closed Workspace folder")
        if not selection:
            return
        try:
            install(Path(selection), doc, name.get().strip())
        except (ValueError, OSError) as error:
            messagebox.showerror("Unable to import", f"Choose a closed, writable Vela Workspace.\n\n{error}", parent=app)
            return
        messagebox.showinfo("Device created", "Open Vela Portable, wake your device and go to Files.", parent=app)
        app.destroy()

    tk.Button(app, text="Choose workspace and create", command=submit, font=("Segoe UI", 11, "bold"),
              bg="#7041e5", fg="white", relief="flat", cursor="hand2").pack(fill="x", pady=(18, 0), ipady=8)
    app.mainloop()


if __name__ == "__main__":
    run()

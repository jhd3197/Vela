# Vela Images · document starter preview

The Windows demo imports a signed **Offline classroom** with three original
text lessons and the light theme. The publisher key and the sample travel
inside the app. Verify the source of the app before opening it.

1. Close Vela Portable and save a backup.
2. Open **Vela Images.exe**. Review the documents and choose a new device name.
3. Select your portable **Workspace** folder. Open Vela Portable again and
   wake the new device. Open Files to read the lessons.

This format contains readable text. Anyone with the image can read it.
Do not use it for secrets or personal backups. Each import starts a fresh
device with no apps, credentials, history, permissions or automation scripts.
The Windows demo imports only the example. Use the command line for other
trusted publishers. Never extract an image to an existing device.

## Create or verify a custom image

Use Python 3.11+ and the cryptography package in the sibling Vela development
environment. Keep the encrypted signing key outside the shared folder.
Confirm the public key with the publisher through a channel you already
trust. A key supplied alongside an unknown image cannot establish its source.

```sh
python scripts/vela_image.py keygen publisher
python scripts/vela_image.py export lessons.velaimage --key publisher/private.pem --name Class --license MIT Lesson.txt
python scripts/vela_image.py inspect lessons.velaimage --trust publisher/public.pem
python scripts/vela_image.py import lessons.velaimage --trust publisher/public.pem --workspace E:/Vela/Workspace --name Class
python tests/image_test.py
```

Select individual UTF-8 .txt or .md files with short, simple filenames.
Limit each to 1 MiB, the full image to 12 MiB, and the collection to 64 files.
Check redistribution rights before sharing. The signature authenticates
the publisher and image contents. It does not tell you whether the advice
or links in a document are safe.

## Build the example on Windows

In a fresh build directory, generate the example with a one-time publisher
key and package the signed documents and public key together. The private
key is never saved. Run from the Desktop repository with PyInstaller and
Tk available in the build environment.

```powershell
python scripts/education.py build/education
python -m PyInstaller --windowed --onefile --name "Vela Images" --specpath build --workpath build/work --distpath build/dist --add-data "build/education:education" scripts/image_wizard.py
```

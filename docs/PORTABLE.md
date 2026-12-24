# Vela Portable for Windows

This guide applies to the separate Vela Portable preview with a Devices
window. The regular Vela Server download uses your usual data directory.

**This preview is unencrypted.** Anyone who has the folder can read or
change your data. Use a trusted PC and expendable files. Keep a separate
backup. A host can observe your session and retain caches, logs, downloads
or other traces. Devices share the host operating system and permissions.

## Take your devices with you

1. Extract the entire Vela folder to a short, writable path such as
   `E:\Vela`. Leave other files on the drive outside that folder.
   Use Windows with Microsoft Edge WebView2 available.
2. Open **Vela.exe**. Check for **Vela Portable** and **Unencrypted workspace**.
   The space shown is shared by everything on the drive. Return to Devices
   to refresh it. If space is unavailable, check the drive in File Explorer.
   Enter a name and choose **Create and open**. Use **New device** for another.
3. Use **Sleep** to stop one device. Choose **Wake and open** to resume it.
   Choose **Storage** to check that device’s folder and dashboard profile
   sizes without waking it. **Refresh** also checks free space on the drive.
   Your normal installed server stays separate.
4. Save your changes and finish transfers. In Devices select **Stop all & close**.
   Wait for Vela to close. Use Windows **Safely Remove Hardware** and wait for
   confirmation before unplugging. If Windows says the drive is busy, keep it
   connected and close any programs using it.
5. To move to another folder or drive, copy the whole closed Vela folder.
   To back up personal data, copy the entire closed **Workspace** to a trusted
   location. That copy also contains private data.

## What moves

The launcher looks for **Workspace** beside itself on every launch.
Keep **Workspace/FORMAT**, the device folders, dashboard profiles, and
**VelaDevice** intact. If opening fails, check the drive is writable,
has free space and is not open in a second copy. Restore a known good
backup if the folder is incomplete.

If Vela can’t read a device’s saved settings, check the drive and choose
**Try again**. If you need to restore a backup, choose **Stop all & close**
first. Keep the current Workspace separately before restoring a closed copy.

Files, server settings and device names travel with the workspace.
Some apps require host tools, external paths, network access or a separate
browser installation. Sign-ins and browser preferences may need to be
set again after a host or port change. Test your apps before relying on them.
This preview has no password, automatic ejection or recovery key.

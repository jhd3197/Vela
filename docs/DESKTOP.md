# Vela Desktop for Windows

Use **Vela Desktop** to keep separate sets of apps and files on the same
Windows PC. Each set is called a device. You can have several open at once.

## Get started

1. On the [Vela downloads page](https://github.com/jhd3197/Vela/releases/latest),
   choose **Vela-Desktop-Setup.exe** under Assets. Older releases including
   0.3.0 only offer the server. If the Desktop installer is missing, that
   release predates Desktop.
2. Run the installer and select **Open Vela Desktop**. Windows needs the
   Microsoft Edge WebView2 Runtime. The installer is unsigned. Check that
   it came from the Vela release page before running it.
3. Give your device a name such as **Home** and select **Create and open**.
   Vela starts it in a window. Open **Marketplace** to add your first app.
4. Return to **Devices** and select **New device** to create another.
   Open **Files** in each device to see its own documents.

If the first window fails to open, look for the saved device in **Devices**
and select **Try again**. If Vela cannot find its device server, close
Desktop and run **Vela-Desktop-Setup.exe** again to repair the installation.
Reopen the saved device with **Wake and open**. Named devices include
their own server and do not need the separate tray server.

## Daily use

The bar on the left switches between three sections, and the toolbar holds
the main actions. The **File**, **View** and **Help** menus offer the same ones.

- **Get started** has shortcuts for new and returning users, including how
  to back up your devices.
- **Devices** lists your devices with their controls.
- **Resources** shows how much of this computer’s processor, memory and
  drive is in use, and how much space each device takes. The readings cover
  the whole computer and refresh only while you have this section open.
  A ring turns amber at 90%. Choose **Measure again** to refresh the
  device sizes.

- **Open** brings an active device to the front. Closing a dashboard window
  leaves that device running while Desktop stays open.
- Save your work and select **Sleep** to stop a device. **Wake and open**
  starts it again with its apps and files. Closing all Desktop windows stops
  the device servers.
- When two or more devices are running, choose **Sleep all** to review
  their names. Save your work, then choose **Sleep devices**. The library
  stays open so you can check that each device says **Asleep**. Choose
  **Keep running** to cancel. A separate Vela Server keeps running.
- To restart just one device, save your work, select the circular arrow
  (**Restart**) in its row and choose **Restart device**. Other devices stay open. Choose
  **Keep running** to cancel. If you see **Stopping…**, let the device
  finish saving and select **Check again**. If reopening fails, **Try again**
  opens the same saved device.
- Choose the drive icon (**Storage**) in a device’s row to see its folder size,
  dashboard profile size and free space on the drive. **Refresh** checks
  again without waking a sleeping device. **At least** means some files
  could not be counted. Vela skips linked folders and inaccessible files.
  Expand **How to back up this library** for instructions.
- To update, open **Settings → Updates** inside a device and select
  **Copy release link**. Paste the link into your browser and download
  **Vela-Desktop-Setup.exe**. If copying fails, select the address and
  copy it by hand. Save your work, close Desktop and run the installer.
  The update applies to all devices. Each device has its own preference
  for checking for new versions.
  Uninstalling Desktop leaves device data in your Windows account.
  [Back up your library](#back-up-one-device) before changing computers.
- If you already run Vela Server, **Open existing server** connects to the
  local tray server. Start it from the tray if the window says it is waiting.
  Your existing server and its files stay separate from named devices.
- If a device says **Can’t read device name**, the other devices remain
  available. Check that the device folder is accessible, then select
  **Check again**. The eight characters beside **Device** identify the
  start of its folder name under `devices`. If you need to restore a
  missing `name` file, close Desktop first and use that same device’s backup.
- If Vela **can’t read the saved settings**, check that the drive is
  available and choose **Try again**. Your other devices can stay open.
  If you need to restore files, close Desktop first. Keep a separate copy
  of the current library, then restore the affected device’s complete
  `data` folder from its own backup. Reopen Desktop and choose **Wake and
  open**. An older backup may be missing recent changes.

Devices share Windows and your user permissions. They are for trusted apps
and do not isolate untrusted programs. Anyone using your Windows account
can open them. Local devices listen only on this computer. For a dashboard
you can reach from your phone, use [Vela Server](SERVER.md).

## Back up one device

Open the device you want to protect. In **Settings → Backups & storage**,
choose **Create backup**, then **Verify** beside the new copy. The backup
stays on that device. Its daily schedule runs only while the device is awake.
You can [restore the saved settings, layouts and Vela app data](APPS.md#back-up-and-restore)
without closing your other devices.

Back up managed web apps from their own settings. To include Files, uploaded
wallpapers and the rest of your library, save your work and use **Sleep**
or **Sleep all**. Wait for every device to say **Asleep**, then close
Desktop and copy the entire `%LOCALAPPDATA%\app.vela.desktop` folder to a
trusted second drive. Keep this copy private.

The library includes Vela’s default **Downloads** folder. If you added
folders outside the library in **Settings → Files**, back those up
separately. After a move, check each folder path. You can remove old
shares one at a time even when several drives are disconnected. Removing
a share leaves the files on disk. Add the folders again at their new
locations and check whether each should allow changes.

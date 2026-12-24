# Vela Vault for Windows · experimental

Use only disposable data on a trusted computer. The Windows mount integration
still needs verification with real VeraCrypt volumes and a removable drive.
Keep separate backups. Windows, installed software and an unlocked session
can expose files or leave traces. Vela uses a host WebView profile for the
launcher, and places device profiles inside the open volume.

1. Install [VeraCrypt](https://veracrypt.io/) for Windows in its standard
   C drive location. Vela doesn't install a driver or request your password.
2. Extract the entire preview into a new folder and open **Vela Vault.exe**.
   Use **Open VeraCrypt wizard** to create a **standard encrypted file
   container** at the exact location shown, named **Personal.vela**.
   Choose a new file. Never format the USB drive or a partition.
   Keep the password somewhere safe. There is no Vela recovery service.
3. Close the wizard. Unlock using VeraCrypt's own prompt. On an empty
   container, choose **Set up an empty volume** if needed. Vela creates
   a fresh Workspace there. It does not move existing plaintext data.
4. Create one or more named devices. The space shown in Devices is shared
   by all devices inside the open volume. Save edits before choosing **Stop all
   & lock** in Devices. Keep the drive connected until Vela confirms closure.
   Close Vela Vault and use Windows **Safely Remove Hardware**.
5. If locking fails, close programs using the drive, then retry. If Vela
   exits unexpectedly, verify the volume in VeraCrypt and close it there.
   Never pull the drive after an error or force a dismount. Back up the
   closed container before moving or upgrading it.

Vela checks the mounted volume against the selected container through the
[VeraCrypt Windows driver interface](https://github.com/veracrypt/VeraCrypt/blob/master/src/Common/Apidrvr.h).
The [Windows commands](https://veracrypt.io/en/Command%20Line%20Usage%20for%20Windows.html)
request no history or new password caching. Check VeraCrypt's own settings
and any previously cached passwords before using a shared host.
See its [security model](https://veracrypt.io/en/Security%20Model.html).

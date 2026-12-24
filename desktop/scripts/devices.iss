#ifndef Bundle
  #error Supply the tested portable bundle directory
#endif
#ifndef Output
  #error Supply a separate output directory
#endif

[Setup]
AppName=Vela Desktop
AppVersion={#Version}
VersionInfoVersion={#Version}
AppPublisher=Vela
AppSupportURL=https://github.com/jhd3197/Vela/issues
SetupIconFile={#SourcePath}\..\src-tauri\icons\icon.ico
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
OutputDir={#Output}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
RestartApplications=no
#ifdef LayoutTest
AppId=Vela.Devices.LayoutTest
DefaultDirName={tmp}\VelaDevicesLayout
OutputBaseFilename=vela-devices-layout-test
Uninstallable=yes
CreateUninstallRegKey=no
UsePreviousAppDir=no
CloseApplications=no
#else
AppId=Vela.Desktop
DefaultDirName={localappdata}\Programs\Vela Desktop
UninstallDisplayIcon={app}\Vela Desktop.exe
OutputBaseFilename=Vela-Desktop-Setup
#endif

[Files]
Source: "{#Bundle}\Vela Desktop.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Bundle}\VelaDevice\*"; DestDir: "{app}\VelaDevice"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Bundle}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Bundle}\README.md"; DestDir: "{app}"; Flags: ignoreversion

#ifndef LayoutTest
[Icons]
Name: "{userprograms}\Vela Desktop"; Filename: "{app}\Vela Desktop.exe"; Parameters: "--devices"; WorkingDir: "{app}"

[Run]
Filename: "{app}\Vela Desktop.exe"; Parameters: "--devices"; Description: "Open Vela Desktop"; Flags: postinstall nowait skipifsilent
#endif

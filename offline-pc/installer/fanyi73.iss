; Fānyì 73 installer for Windows (Inno Setup 6). Built by .github/workflows/offline.yml on GitHub's Windows machine:
;   iscc /DPkg=<unzipped Fanyi73-Offline folder> /DOut=<output folder> /DFanyiVer=<version> fanyi73.iss
; Installs for the current user only (no admin password), adds Start menu and Desktop shortcuts, and an uninstaller
; in Windows Settings → Apps. Everything the app needs is inside: no internet is used.
#ifndef FanyiVer
  #define FanyiVer "1.0"
#endif

[Setup]
AppId={{6E0B7C2A-73F1-4C3E-9B1D-F4A7317300FA}
AppName=Fānyì 73
AppVersion={#FanyiVer}
AppVerName=Fānyì 73 ({#FanyiVer})
AppPublisher=Bikash Thapa
AppCopyright=(c) Bikash Thapa. All rights reserved.
AppPublisherURL=https://avikbik.github.io/fanyi-73/
DefaultDirName={autopf}\Fanyi73
DefaultGroupName=Fānyì 73
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir={#Out}
OutputBaseFilename=Fanyi73-Setup
SetupIconFile=fanyi73.ico
UninstallDisplayIcon={app}\Fanyi73.exe
UninstallDisplayName=Fānyì 73
; The voice packs are already compressed, so packing them again only costs time.
Compression=lzma2/fast
SolidCompression=no
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=force
RestartApplications=no

[Messages]
WelcomeLabel2=This will install [name] on your computer.%n%nEverything it needs is included, so no internet is needed, now or later.%n%nAfter installing, open it from the Fānyì 73 icon on your Desktop or in the Start menu.

[Tasks]
Name: "desktopicon"; Description: "Put a Fānyì 73 icon on the Desktop"; GroupDescription: "Shortcuts:"

[InstallDelete]
; An update replaces the app's files completely (your progress is kept: it is stored elsewhere).
Type: filesandordirs; Name: "{app}\site"

[Files]
Source: "{#Pkg}\site\*"; DestDir: "{app}\site"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "Fanyi73.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "fanyi73.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Pkg}\README.txt"; DestDir: "{app}"; Flags: ignoreversion isreadme

[Icons]
Name: "{autoprograms}\Fānyì 73"; Filename: "{app}\Fanyi73.exe"; WorkingDir: "{app}"; IconFilename: "{app}\fanyi73.ico"; Comment: "Learn Chinese offline"
Name: "{autodesktop}\Fānyì 73"; Filename: "{app}\Fanyi73.exe"; WorkingDir: "{app}"; IconFilename: "{app}\fanyi73.ico"; Comment: "Learn Chinese offline"; Tasks: desktopicon

[Run]
Filename: "{app}\Fanyi73.exe"; Description: "Open Fānyì 73 now"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/f /im Fanyi73.exe"; Flags: runhidden; RunOnceId: "StopFanyi73"

[Code]
// Uninstall: ask whether to keep the person's progress (it lives in %LOCALAPPDATA%\Fanyi73, outside the app folder),
// so installing again later brings it back. A silent uninstall keeps it unless /DELETEDATA is given.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var Data: String; DeleteIt: Boolean;
begin
  if CurUninstallStep = usPostUninstall then begin
    Data := ExpandConstant('{localappdata}\Fanyi73');
    if not DirExists(Data) then exit;
    if UninstallSilent then
      DeleteIt := Pos('/DELETEDATA', Uppercase(GetCmdTail)) > 0
    else
      DeleteIt := MsgBox('Also delete your Fānyì 73 progress, decks and voice packs on this PC?' + #13#10#13#10 +
        'Choose No to keep them, so they come back if you install Fānyì 73 again.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
    if DeleteIt then DelTree(Data, True, True, True);
  end;
end;

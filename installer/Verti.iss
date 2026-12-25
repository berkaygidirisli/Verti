; Verti's installer (Inno Setup 6). This file is UTF-8 with a byte order mark, so the Turkish texts are read right: keep it. Made by tools/make-installer.ps1, which publishes Verti and hands this script the
; version and the folder to pack:  ISCC /DAppVersion=2.0.0 /DSource=<publish folder> /O<output folder> Verti.iss
;
; It installs for this Windows user only, without admin rights, into %LocalAppData%\Programs\Verti: the folder
; Verti's release copy has always lived in, so installing over a copy built by hand simply replaces it.
; What Verti keeps (%AppData%\Verti: settings, cards' data, Google sign-in; %LocalAppData%\Verti\models) is never
; touched, not by installing and not by uninstalling.

#ifndef AppVersion
  #error Give the version: /DAppVersion=2.0.0
#endif
#ifndef Source
  #error Give the published folder: /DSource=...
#endif

[Setup]
; Never change AppId: it is how a newer installer finds the Verti already installed.
AppId={{6E0B1E0C-5C7B-4A53-9D0A-7C2B8F4E5A21}
AppName=Verti
AppVersion={#AppVersion}
AppVerName=Verti {#AppVersion}
AppPublisher=Verti
AppPublisherURL=https://github.com/berkaygidirisli/Verti
DefaultDirName={localappdata}\Programs\Verti
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
LicenseFile=..\LICENSE
SetupIconFile=..\src\Verti.App\Assets\verti.ico
UninstallDisplayIcon={app}\Verti.exe
UninstallDisplayName=Verti
OutputBaseFilename=Verti-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; Verti is closed by this script itself (CloseVerti): as a wallpaper it has no window to ask.
CloseApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "tr"; MessagesFile: "compiler:Languages\Turkish.isl"

[CustomMessages]
en.StartWithWindows=Start Verti when I sign in to Windows
tr.StartWithWindows=Windows'ta oturum açtığımda Verti'yi başlat
en.NeedsDotNet=Verti needs the .NET 10 Desktop Runtime (x64), which is not on this PC.%n%nOpen its download page now? Install it, then run this setup again.
tr.NeedsDotNet=Verti için .NET 10 Desktop Runtime (x64) gerekli, ancak bu bilgisayarda yok.%n%nİndirme sayfası şimdi açılsın mı? Onu kurduktan sonra bu kurulumu yeniden çalıştırın.

[Tasks]
Name: "startup"; Description: "{cm:StartWithWindows}"

[InstallDelete]
; Files of an older Verti that this one no longer has. Only the program's own folder: nothing of the owner's is in it.
Type: filesandordirs; Name: "{app}\*"

[Files]
Source: "{#Source}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Verti"; Filename: "{app}\Verti.exe"

[Registry]
; The same value Verti's own "Start with Windows" setting writes (Services/Startup.cs).
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "Verti"; ValueData: """{app}\Verti.exe"""; Tasks: startup

[Run]
Filename: "{app}\Verti.exe"; Description: "{cm:LaunchProgram,Verti}"; Flags: nowait postinstall skipifsilent

[Code]
const
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';

{ The .NET 10 Desktop Runtime, which Verti runs on: any 10.x folder of it. }
function HasDotNet(): Boolean;
var
  Found: TFindRec;
begin
  Result := FindFirst(ExpandConstant('{commonpf64}\dotnet\shared\Microsoft.WindowsDesktop.App\10.*'), Found);
  if Result then FindClose(Found);
end;

function InitializeSetup(): Boolean;
var
  Code: Integer;
begin
  Result := HasDotNet();
  if Result then Exit;
  if WizardSilent() then Exit;
  if MsgBox(CustomMessage('NeedsDotNet'), mbConfirmation, MB_YESNO) = IDYES then
    ShellExec('open', 'https://dotnet.microsoft.com/download/dotnet/10.0', '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;

{ Ends a running Verti (and waits for it), so its files can be replaced or removed. }
procedure CloseVerti();
var
  Code: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/f /im Verti.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(1000);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  CloseVerti();
  Result := '';
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then CloseVerti();
  { Start with Windows may have been turned on in Verti's settings, not here: the entry goes either way. }
  if Step = usPostUninstall then RegDeleteValue(HKEY_CURRENT_USER, RunKey, 'Verti');
end;

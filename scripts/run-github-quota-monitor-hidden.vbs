Option Explicit

Dim shell
Dim command
Dim exitCode

Set shell = CreateObject("WScript.Shell")
command = """C:\Program Files\nodejs\node.exe"" ""C:\Users\ADMIN\my-night-shift\scripts\github-quota-monitor.mjs"" --once"
exitCode = shell.Run(command, 0, True)
WScript.Quit exitCode

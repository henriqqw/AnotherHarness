@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\..\..\..\SQUID.exe" --expose-internals "%~dp0..\..\..\app.asar\squid\node_modules\@squidharness\squid-desktop-host\lib\cli.js" %*
exit /b %errorlevel%

@echo off
setlocal DisableDelayedExpansion
set "signTool=%SQUID_DESKTOP_WINDOWS_SIGNTOOL%"
set "certificateFile=%SQUID_DESKTOP_WINDOWS_CER_FILE%"
set "tokenPin=%SQUID_DESKTOP_WINDOWS_TOKEN_PIN%"
set "keyContainer=%SQUID_DESKTOP_WINDOWS_KEY_CONTAINER%"
set "targetFile=%SQUID_DESKTOP_WINDOWS_SIGN_TARGET%"
set "appendSignature="
if "%SQUID_DESKTOP_WINDOWS_SIGN_APPEND%"=="1" set "appendSignature=/as"
set "SQUID_DESKTOP_WINDOWS_SIGNTOOL="
set "SQUID_DESKTOP_WINDOWS_CER_FILE="
set "SQUID_DESKTOP_WINDOWS_TOKEN_PIN="
set "SQUID_DESKTOP_WINDOWS_KEY_CONTAINER="
set "SQUID_DESKTOP_WINDOWS_SIGN_TARGET="
set "SQUID_DESKTOP_WINDOWS_SIGN_APPEND="
set "signTool=" & set "certificateFile=" & set "tokenPin=" & set "keyContainer=" & set "targetFile=" & set "appendSignature=" & "%signTool%" sign /v /fd sha256 /f "%certificateFile%" /kc "[{{%tokenPin%}}]=%keyContainer%" /csp "eToken Base Cryptographic Provider" %appendSignature% "%targetFile%"
exit /b %errorlevel%
